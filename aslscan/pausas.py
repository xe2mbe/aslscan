"""
Pausas: horarios en que el nodo se queda callado (por ejemplo, durante un boletín o una red).

Cada pausa dice cuándo (días de la semana o una fecha, de una hora a otra, en la hora del nodo o en la de otra
zona: así un boletín de Chicago o de Tijuana se recorre solo con el horario de verano) y qué calla:

  anuncios  los anuncios programados no salen (la bitácora dice «saltado: en pausa»). Mandar uno a mano sí sale.
  alertas   alertas de clima y pronóstico (ASLSCAN) / avisos de la fuente de avisos (HAMNA, salen al terminar)
  sismos    alertas de sismos (solo ASLSCAN; de fábrica no se callan)
  tonos     al empezar hace «Silenciar todos» (rptconf.silenciar: nounkeyct = 1 y linkunkeyct vacío) y al terminar
            «Regresar los tonos». app_rpt no los cambia en vivo: se aplica reiniciando Asterisk (rptconf.aplicar),
            siempre con el canal libre. Reiniciar corta los enlaces, así que para regresarlos espera además a que
            no quede conectado ningún enlace que no estuviera al empezar (el del boletín); los fijos que vuelven
            solos no estorban. «Regresar ahora» en la página no espera a los enlaces.

Todo se guarda en pausas.json (carpeta de datos): las pausas y lo que ya se hizo (sobrevive un reinicio).
Lo llama el programador cada pocos segundos (tick).
"""
import datetime as dt
import json
import logging
import os
import re
import subprocess
import threading
import time

from . import backends, paths, settings, tz

log = logging.getLogger(__package__ + ".pausas")

HORA_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_PAUSAS = 40
CADA_TONOS = 10          # s entre revisiones de los tonos
_lock = threading.RLock()
_ult = {"t": 0.0}
_estado_vivo = {"espera": ""}          # por qué todavía no se silencian / regresan los tonos (para la página)


def categorias():
    """Lo que se puede callar en esta app."""
    aqui = os.path.dirname(os.path.abspath(__file__))
    if os.path.exists(os.path.join(aqui, "alertas.py")):
        return ["anuncios", "alertas", "sismos", "tonos"]
    return ["anuncios", "alertas", "tonos"]          # HAMNA: «alertas» = la fuente de avisos


# ── Guardado ─────────────────────────────────────────────────────────────────
def _archivo():
    return paths.data_dir() / "pausas.json"


def _leer():
    try:
        d = json.loads(_archivo().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    if not isinstance(d.get("pausas"), list):
        d["pausas"] = []
    if not isinstance(d.get("estado"), dict):
        d["estado"] = {}
    d["estado"].setdefault("saltar", [])
    d["estado"].setdefault("tonos", None)
    return d


def _guardar(d):
    f = _archivo()
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(str(tmp), str(f))


def _limpia(datos, actual=None):
    p = dict(actual or {})
    nombre = str(datos.get("nombre") or "").strip()[:60]
    if not nombre:
        raise ValueError("Ponle un nombre a la pausa")
    modo = datos.get("modo") if datos.get("modo") in ("dias", "fecha") else "dias"
    dias = "".join(sorted(set(c for c in str(datos.get("dias") or "") if c in "0123456")))
    fecha = str(datos.get("fecha") or "").strip()
    if modo == "dias" and not dias:
        raise ValueError("Elige al menos un día")
    if modo == "fecha":
        if not FECHA_RE.match(fecha):
            raise ValueError("Elige la fecha")
        try:
            dt.datetime.strptime(fecha, "%Y-%m-%d")
        except ValueError:
            raise ValueError("Fecha inválida")
    desde, hasta = str(datos.get("desde") or "").strip(), str(datos.get("hasta") or "").strip()
    if not HORA_RE.match(desde) or not HORA_RE.match(hasta):
        raise ValueError("Las horas van como HH:MM (de 00:00 a 23:59)")
    if desde == hasta:
        raise ValueError("La hora de inicio y la de fin no pueden ser la misma")
    zona = str(datos.get("zona") or "").strip()
    if zona and not tz.valid(zona):
        raise ValueError("Zona horaria desconocida: {}".format(zona))
    que = {k: bool(datos.get(k)) for k in categorias()}
    if not any(que.values()):
        raise ValueError("Elige qué se calla en la pausa")
    p.update(nombre=nombre, modo=modo, dias=dias, fecha=fecha, desde=desde, hasta=hasta, zona=zona,
             activo=bool(datos.get("activo", True)), **que)
    return p


def guardar(datos, pid=None, usuario=""):
    with _lock:
        d = _leer()
        if pid is None:
            if len(d["pausas"]) >= MAX_PAUSAS:
                raise ValueError("Ya hay {} pausas".format(MAX_PAUSAS))
            p = _limpia(datos)
            p["id"] = max([x["id"] for x in d["pausas"]] + [0]) + 1
            d["pausas"].append(p)
        else:
            i = _indice(d, pid)
            p = _limpia(datos, d["pausas"][i])
            d["pausas"][i] = p
        _guardar(d)
    log.info("%s guardó la pausa «%s»", usuario or "?", p["nombre"])
    return p


def _indice(d, pid):
    for i, x in enumerate(d["pausas"]):
        if x["id"] == pid:
            return i
    raise ValueError("Esa pausa ya no existe")


def borrar(pid, usuario=""):
    with _lock:
        d = _leer()
        p = d["pausas"].pop(_indice(d, pid))
        _guardar(d)
    log.info("%s borró la pausa «%s»", usuario or "?", p["nombre"])


def activar(pid, on, usuario=""):
    with _lock:
        d = _leer()
        d["pausas"][_indice(d, pid)]["activo"] = bool(on)
        _guardar(d)


# ── Cuándo ───────────────────────────────────────────────────────────────────
def _min(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _dia_ok(p, fecha):
    if p.get("modo") == "fecha":
        return fecha.strftime("%Y-%m-%d") == p.get("fecha")
    return str(fecha.weekday()) in (p.get("dias") or "")


def _a_nodo(fecha, minuto, zona):
    t = dt.datetime(fecha.year, fecha.month, fecha.day) + dt.timedelta(minutes=minuto)
    return tz.to_node(t, zona) if zona else t


def ocurrencia(p, now=None):
    """Si la pausa está corriendo a la hora *now* (hora del nodo): {"clave", "inicio", "fin"} (hora del nodo).
    Una pausa de 23:00 a 01:00 empieza el día elegido y termina al día siguiente."""
    now = (now or dt.datetime.now()).replace(second=0, microsecond=0)
    zona = p.get("zona") or ""
    t = tz.node_to_zone(now, zona) if zona else now
    hm, a, b = t.hour * 60 + t.minute, _min(p["desde"]), _min(p["hasta"])
    inicio = None
    if a < b:
        if a <= hm < b and _dia_ok(p, t.date()):
            inicio = t.date()
    else:
        if hm >= a and _dia_ok(p, t.date()):
            inicio = t.date()
        elif hm < b and _dia_ok(p, t.date() - dt.timedelta(days=1)):
            inicio = t.date() - dt.timedelta(days=1)
    if inicio is None:
        return None
    fin_dia = inicio + dt.timedelta(days=0 if a < b else 1)
    return {"clave": "{}@{}".format(p["id"], inicio.strftime("%Y-%m-%d")),
            "inicio": _a_nodo(inicio, a, zona), "fin": _a_nodo(fin_dia, b, zona)}


def proxima(p, now=None, dias=9):
    """La siguiente vez que empieza (hora del nodo) o None."""
    now = (now or dt.datetime.now()).replace(second=0, microsecond=0)
    zona = p.get("zona") or ""
    hoy = (tz.node_to_zone(now, zona) if zona else now).date()
    if p.get("modo") == "fecha":           # un día: puede ser dentro de meses
        try:
            f = dt.datetime.strptime(p.get("fecha") or "", "%Y-%m-%d").date()
        except ValueError:
            return None
        ini = _a_nodo(f, _min(p["desde"]), zona)
        return ini if ini > now else None
    for i in range(-1, dias):
        f = hoy + dt.timedelta(days=i)
        if _dia_ok(p, f):
            ini = _a_nodo(f, _min(p["desde"]), zona)
            if ini > now:
                return ini
    return None


def _corriendo(d, now):
    """[(pausa, ocurrencia)] de las pausas activas que están corriendo (sin las que se terminaron a mano)."""
    out = []
    for p in d["pausas"]:
        if not p.get("activo", True):
            continue
        o = ocurrencia(p, now)
        if o and o["clave"] not in d["estado"]["saltar"]:
            out.append((p, o))
    return out


def activa(que, now=None):
    """La pausa que calla *que* ahora mismo (dict con su «fin»), o None. Nunca truena: sin pausas, None."""
    try:
        d = _leer()
        for p, o in _corriendo(d, now):
            if p.get(que):
                return dict(p, fin=o["fin"].strftime("%Y-%m-%d %H:%M"))
    except Exception:
        log.exception("Pausas")
    return None


def terminar(usuario=""):
    """«Terminar ahora»: las pausas que están corriendo dejan de valer hasta su siguiente vez."""
    with _lock:
        d = _leer()
        cor = _corriendo(d, None)
        for _p, o in cor:
            d["estado"]["saltar"].append(o["clave"])
        d["estado"]["saltar"] = d["estado"]["saltar"][-30:]
        _guardar(d)
    if cor:
        log.info("%s terminó antes la pausa «%s»", usuario or "?", ", ".join(p["nombre"] for p, _o in cor))
    _ult["t"] = 0.0
    return len(cor)


# ── Tonos de cortesía ────────────────────────────────────────────────────────
def _xnode(nodo):
    try:
        r = subprocess.run([backends.asterisk_bin(), "-rx", "rpt xnode {}".format(nodo)],
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=8)
        out = r.stdout.decode(errors="ignore")
    except Exception:
        return None
    if "RPT_" not in out:
        return None
    v = {}
    for linea in out.splitlines():
        m = re.match(r"^\s*(RPT_\w+)=(.*)$", linea)
        if m:
            v[m.group(1)] = m.group(2).strip()
    return v


def _enlaces(v):
    """RPT_ALINKS=2,60868TU,2000TK → {"60868", "2000"}"""
    return set(re.sub(r"[TRCM][UK]$", "", x.strip()) for x in (v.get("RPT_ALINKS") or "").split(",")[1:] if x.strip())


def _canal_libre(v):
    if v.get("RPT_RXKEYED") == "1" or v.get("RPT_TXKEYED") == "1":
        return False
    return not any(re.match(r"^\w+[TRCM]K$", x.strip()) for x in (v.get("RPT_ALINKS") or "").split(",")[1:])


def _tonos_estado(cfg):
    """(se pueden manejar desde aquí, todos silenciados, nodo)"""
    from . import rptconf
    st = rptconf.estado(cfg)
    if not st.get("disponible") or not rptconf._comando_reinicio():
        return False, False, ""
    nk = (st.get("interruptores") or {}).get("nounkeyct") or {}
    nk = nk.get("valor") if nk.get("valor") is not None else nk.get("fabrica")
    lk = ((st.get("uso") or {}).get("linkunkeyct") or {}).get("valor") or ""
    return True, str(nk) == "1" and not lk, st.get("nodo") or ""


def _cambiar_tonos(cfg, apagar, motivo):
    """Escribe rpt.conf (si esto falla, truena: no cambió nada) y reinicia Asterisk en segundo plano (si eso
    falla, rpt.conf ya quedó escrito: la página muestra «cambios sin aplicar»)."""
    from . import rptconf
    rptconf.silenciar(cfg, apagar)
    try:
        rptconf.aplicar(cfg, motivo)
    except Exception as e:
        log.warning("%s: no pude reiniciar Asterisk (%s); el cambio queda en rpt.conf sin aplicar", motivo, e)


def _tick_tonos(d, now, forzar_regreso=False):
    """Máquina de los tonos. Devuelve True si cambió el estado guardado."""
    from . import rptconf
    cfg = settings.load()
    quiere = next((p for p, _o in _corriendo(d, now) if p.get("tonos")), None)
    t = d["estado"].get("tonos")
    if not quiere and not t:
        _estado_vivo["espera"] = ""
        return False
    if rptconf._aplicar.get("estado") == "aplicando":
        _estado_vivo["espera"] = "Asterisk se está reiniciando"
        return False
    puede, callados, nodo = _tonos_estado(cfg)
    if not puede:
        _estado_vivo["espera"] = "Este nodo no permite cambiar los tonos desde aquí"
        if t and not quiere:
            d["estado"]["tonos"] = None
            return True
        return False
    v = _xnode(nodo)
    if quiere and not t:
        if callados:                 # ya estaban callados (a mano): al terminar no se regresan
            d["estado"]["tonos"] = {"pausa": quiere["id"], "nombre": quiere["nombre"], "ya_estaban": True,
                                    "enlaces": sorted(_enlaces(v or {})), "desde": time.time()}
            _estado_vivo["espera"] = ""
            log.info("Pausa «%s»: los tonos ya estaban silenciados", quiere["nombre"])
            return True
        if v is None or not _canal_libre(v):
            _estado_vivo["espera"] = "Esperando a que el canal esté libre para silenciar los tonos"
            return False
        enl = sorted(_enlaces(v))
        log.info("Pausa «%s»: silencio los tonos de cortesía (reinicia Asterisk)", quiere["nombre"])
        try:
            _cambiar_tonos(cfg, True, "Pausa «{}»".format(quiere["nombre"]))
        except Exception as e:
            log.warning("Pausa «%s»: no pude silenciar los tonos: %s", quiere["nombre"], e)
            _estado_vivo["espera"] = "No pude silenciar los tonos: {}".format(e)
            return False
        d["estado"]["tonos"] = {"pausa": quiere["id"], "nombre": quiere["nombre"], "ya_estaban": False,
                                "enlaces": enl, "desde": time.time()}
        _estado_vivo["espera"] = ""
        return True
    if quiere and t:
        if t.get("pausa") != quiere["id"]:          # una pausa pegada a otra: sigue callado
            t.update(pausa=quiere["id"], nombre=quiere["nombre"])
            return True
        _estado_vivo["espera"] = ""
        return False
    # Ya no hay pausa con tonos: regresarlos
    if t.get("ya_estaban") or not callados:     # estaban callados desde antes, o alguien ya los regresó
        d["estado"]["tonos"] = None
        _estado_vivo["espera"] = ""
        return True
    if v is None or not _canal_libre(v):
        _estado_vivo["espera"] = "Esperando a que el canal esté libre para regresar los tonos"
        return False
    nuevos = sorted(_enlaces(v) - set(t.get("enlaces") or []))
    if nuevos and not forzar_regreso:
        _estado_vivo["espera"] = "Para regresar los tonos hay que reiniciar Asterisk: espero a que se desconecte {}".format(
            ", ".join(nuevos))
        return False
    log.info("Pausa «%s» terminada: regreso los tonos de cortesía (reinicia Asterisk)", t.get("nombre"))
    try:
        _cambiar_tonos(cfg, False, "Fin de la pausa «{}»".format(t.get("nombre")))
    except Exception as e:
        log.warning("No pude regresar los tonos: %s", e)
        _estado_vivo["espera"] = "No pude regresar los tonos: {}".format(e)
        return False
    d["estado"]["tonos"] = None
    _estado_vivo["espera"] = ""
    return True


def regresar_tonos_ya(usuario=""):
    """«Regresar ahora»: no espera a que se desconecten los enlaces (sí a que el canal esté libre)."""
    with _lock:
        d = _leer()
        if not d["estado"].get("tonos"):
            raise ValueError("Los tonos no están callados por una pausa")
        if any(p.get("tonos") for p, _o in _corriendo(d, None)):
            raise ValueError("La pausa sigue corriendo: termínala primero")
        if not _tick_tonos(d, None, forzar_regreso=True):
            raise ValueError(_estado_vivo["espera"] or "Todavía no se puede")
        _guardar(d)
    log.info("%s regresó los tonos sin esperar a los enlaces", usuario or "?")


def tick(now=None):
    if time.time() - _ult["t"] < CADA_TONOS:
        return
    _ult["t"] = time.time()
    with _lock:
        d = _leer()
        if not d["pausas"] and not d["estado"].get("tonos"):
            return
        if _tick_tonos(d, now):
            _guardar(d)


# ── Para la página ───────────────────────────────────────────────────────────
def resumen():
    d = _leer()
    now = dt.datetime.now().replace(second=0, microsecond=0)
    cor = {p["id"]: o for p, o in _corriendo(d, now)}
    out = []
    for p in d["pausas"]:
        x = dict(p)
        o = ocurrencia(p, now) if p.get("activo", True) else None
        x["corriendo"] = p["id"] in cor
        x["terminada"] = bool(o and not x["corriendo"])
        x["fin"] = o["fin"].strftime("%Y-%m-%d %H:%M") if o else ""
        pr = proxima(p, now) if p.get("activo", True) else None
        x["proxima"] = pr.strftime("%Y-%m-%d %H:%M") if pr else ""
        x["zona_txt"] = tz.short(p["zona"]) if p.get("zona") else ""
        out.append(x)
    cfg = settings.load()
    try:
        puede = _tonos_estado(cfg)[0]
    except Exception:
        puede = False
    t = d["estado"].get("tonos")
    return {"pausas": out, "categorias": categorias(), "zonas": [{"id": z, "nombre": n} for z, n in tz.ZONAS],
            "tonos_disponible": puede,
            "tonos": dict(t, espera=_estado_vivo["espera"]) if t else ({"espera": _estado_vivo["espera"]}
                                                                         if _estado_vivo["espera"] else None)}
