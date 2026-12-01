"""
ASLSCAN — avisos de conexión: decir con voz (solo en el radio de este nodo) y/o
mandar por Telegram cuando un nodo se conecta o se desconecta.

No usa connpgm/discpgm de rpt.conf: se cuelga del historial de conexiones
(historial.py), que revisa el nodo cada 3 s y ve también lo que no pasa por
ASLSCAN (DTMF por radio, otro nodo que se conecta, startup_macro…). Así no hay
que tocar rpt.conf ni reiniciar Asterisk, HAMNA puede tener los suyos en el
mismo nodo y funciona también en IRLP (Telegram; la voz es solo AllStar).

Tres eventos, cada uno con su casilla y su frase:
  entrante     otro nodo se conectó a este           (direccion IN)
  saliente     este nodo se conectó a otro           (direccion OUT)
  desconexion  se cayó cualquiera de las dos

La frase lleva {nodo}, {indicativo}, {descripcion}, {ubicacion}, {mi_nodo} y
{duracion} (solo al desconectar). Los datos salen del directorio de AllStar
(astdb.txt). Lo que no se sabe se quita sin dejar comas sueltas.

Aparte, la casilla «apagar el anuncio de ASL» pone telemdefault = 0 en la
sección del nodo (y al quitarla regresa lo que había); eso cambia rpt.conf y
se aplica al reiniciar Asterisk (rptconf, la franja de cambios sin aplicar).
"""
import json
import logging
import re
import threading
import time

from . import notify, settings

log = logging.getLogger("aslscan.conexaviso")

EVENTOS = ("entrante", "saliente", "desconexion")
FRASES = {
    "entrante": "Se conectó {indicativo}, {ubicacion}, nodo {nodo}",
    "saliente": "Nos conectamos a {indicativo}, {ubicacion}, nodo {nodo}",
    "desconexion": "Se desconectó {indicativo}, nodo {nodo}",
}
VARIABLES = ("nodo", "indicativo", "descripcion", "ubicacion", "mi_nodo", "duracion")
FRASE_MAX = 200
REPETIR_SEG = 60          # el mismo nodo con el mismo evento no se repite antes (enlaces que van y vienen)
ICONO = {"entrante": "↘", "saliente": "↗", "desconexion": "🔌"}
TITULO = {"entrante": "Se conectó a tu nodo", "saliente": "Tu nodo se conectó a otro", "desconexion": "Desconexión"}

_lock = threading.Lock()
_ultimo = {}              # (evento, local, remoto) → time


def clave_frase(evento):
    return "cxa_frase_" + evento


def frase(cfg, evento):
    f = str(cfg.get(clave_frase(evento)) or "").strip()
    return f or FRASES[evento]


def validar_frase(texto):
    """Revisa una frase antes de guardarla. Devuelve la frase limpia (vacía = la de fábrica)."""
    t = re.sub(r"\s+", " ", str(texto or "")).strip()
    if len(t) > FRASE_MAX:
        raise ValueError("La frase puede tener hasta {} caracteres".format(FRASE_MAX))
    malas = sorted({v for v in re.findall(r"\{(\w+)\}", t) if v not in VARIABLES})
    if malas:
        raise ValueError("Variable desconocida: {{{}}}. Usa {}".format(
            malas[0], ", ".join("{" + v + "}" for v in VARIABLES)))
    return t


def _digitos(n):
    """2000 → «2 0 0 0»: los números de nodo se dicen dígito por dígito, como ASL."""
    n = str(n or "")
    return " ".join(n) if n.isdigit() else n


def _duracion(seg):
    if seg is None:
        return ""
    seg = int(seg)
    if seg < 60:
        return "{} segundos".format(seg)
    m = seg // 60
    if m < 60:
        return "{} minuto{}".format(m, "" if m == 1 else "s")
    h, m = divmod(m, 60)
    return "{} hora{}{}".format(h, "" if h == 1 else "s", " {} minuto{}".format(m, "" if m == 1 else "s") if m else "")


def datos(remoto, local, seg=None):
    """Lo que se sabe del nodo remoto para las variables."""
    info = {}
    if str(remoto).isdigit():
        try:
            from . import sessions
            info = sessions.lookup([remoto]).get(str(remoto)) or {}
        except Exception:
            info = {}
    ind = (info.get("indicativo") or "").strip()
    if not ind and not str(remoto).isdigit():
        ind = str(remoto)                # usuarios IAX (XE2MBE-P) o EchoLink sin número
    return {"nodo": str(remoto), "indicativo": ind, "descripcion": (info.get("descripcion") or "").strip(),
            "ubicacion": (info.get("ubicacion") or "").strip(), "mi_nodo": str(local),
            "duracion": _duracion(seg)}


def armar(plantilla, d, voz=True):
    """La frase con los datos. Lo que no se sabe se quita sin dejar «, ,» ni «nodo» suelto."""
    vals = dict(d)
    if not str(d["nodo"]).isdigit():
        # usuario IAX (XE2MBE-P) o EchoLink sin número: su nombre ya va en {indicativo}
        plantilla = re.sub(r"(?i),?\s*\bnodo\s+\{nodo\}", "", plantilla)
        vals["nodo"] = "" if "{indicativo}" in plantilla else d["nodo"]
    if voz:
        vals["nodo"], vals["mi_nodo"] = _digitos(vals["nodo"]), _digitos(d["mi_nodo"])
    # Una variable que no se sabe se va con la coma que la sigue: «Se desconectó {indicativo}, nodo…»
    txt = re.sub(r"\{(\w+)\}(\s*,)?", lambda m: (vals.get(m.group(1), "") + (m.group(2) or ""))
                 if vals.get(m.group(1), "") else "", plantilla)
    txt = re.sub(r"\s*,\s*(,\s*)+", ", ", txt)            # comas seguidas
    txt = re.sub(r"\s+,", ",", txt)
    txt = re.sub(r"(^\s*,\s*|\s*,\s*$)", "", txt)
    txt = re.sub(r"\s{2,}", " ", txt).strip()
    return txt


def evento(tipo, local, remoto, direccion="", seg=None):
    """Lo llama historial.vuelta (fuera de su candado) con cada conexión o desconexión nueva.
    tipo: «conexion» o «desconexion»."""
    try:
        cfg = settings.load()
        if not cfg.get("cxa_on"):
            return
        ev = "desconexion" if tipo == "desconexion" else ("entrante" if direccion == "IN" else
                                                            "saliente" if direccion == "OUT" else "")
        if not ev or not cfg.get("cxa_" + ev):
            return
        k = (ev, str(local), str(remoto))
        ahora = time.time()
        with _lock:
            if ahora - _ultimo.get(k, 0) < REPETIR_SEG:
                return
            _ultimo[k] = ahora
            for x in [x for x, t in _ultimo.items() if ahora - t > REPETIR_SEG]:
                _ultimo.pop(x, None)
        d = datos(remoto, local, seg)
        plantilla = frase(cfg, ev)
        if cfg.get("cxa_voz"):
            _decir(cfg, ev, d, plantilla)
        if cfg.get("cxa_tg"):
            _telegram(ev, d, plantilla)
    except Exception:
        log.exception("Aviso de conexión %s %s→%s", tipo, local, remoto)


def _decir(cfg, ev, d, plantilla):
    from . import anuncios, backends
    if backends.kind(cfg) != "asl":
        return
    texto = armar(plantilla, d, voz=True)
    if not texto:
        return
    anuncios.emisor.encolar_alerta(texto, "🔔 {} {}".format(TITULO[ev], d["nodo"]), "local",
                                   tipo="conexion", clave="cxa:{}:{}".format(ev, d["nodo"]),
                                   motivo="aviso de conexión")


def _telegram(ev, d, plantilla):
    txt = "{} <b>{}</b>\n{}".format(ICONO[ev], TITULO[ev], notify.esc(armar(plantilla, d, voz=False)))
    extra = " · ".join(x for x in (d["descripcion"], d["ubicacion"]) if x)
    if extra and extra not in txt:
        txt += "\n<i>{}</i>".format(notify.esc(extra))
    if ev == "desconexion" and d["duracion"]:
        txt += "\n⏱ {}".format(notify.esc(d["duracion"]))
    # Los repetidos ya se filtraron en evento() (REPETIR_SEG); sin la hora, notify callaría 15 min
    notify.send("conexion", txt, dedupe="cxa:{}:{}:{}:{}".format(ev, d["mi_nodo"], d["nodo"], int(time.time())))


def ejemplo(cfg, ev, nodo="2000", local=None):
    """Para Ajustes: cómo queda la frase (texto para la voz y para Telegram)."""
    local = local or str(cfg.get("node") or "")
    d = datos(nodo, local, 754 if ev == "desconexion" else None)
    if not d["indicativo"] and str(nodo) == "2000":     # sin astdb.txt: un ejemplo que se entienda
        d.update(indicativo="XE1E", ubicacion="Puebla")
    p = frase(cfg, ev)
    return {"voz": armar(p, d, True), "texto": armar(p, d, False)}


# ── Apagar el anuncio de ASL («node 2000 connected to node…») ────────────────
def telemetria(cfg):
    """{disponible, valor efectivo de telemdefault, sección donde está, apagado_por_aslscan}."""
    from . import backends, rptconf
    if backends.kind(cfg) != "asl":
        return {"disponible": False, "motivo": "Solo en nodos AllStarLink / HamVOIP"}
    try:
        with open(rptconf.RPT_CONF, encoding="utf-8", errors="replace") as f:
            secs = rptconf.parse(f.read())
    except OSError as e:
        return {"disponible": False, "motivo": "No pude leer rpt.conf: {}".format(e)}
    nodo = rptconf._nodo(cfg)
    if nodo not in secs:
        return {"disponible": False, "motivo": "No encontré la sección [{}] en rpt.conf".format(nodo)}
    v, donde = rptconf._valor(secs, nodo, "telemdefault")
    return {"disponible": True, "nodo": nodo, "valor": (v or "1").strip(), "seccion": donde or "",
            "apagado": (v or "").strip() == "0", "pendiente": rptconf.pendiente(fresco=False)}


def cambiar_telemetria(cfg, apagar):
    """apagar: telemdefault = 0 en la sección del nodo, guardando lo que había.
    encender: regresa lo que había (o quita la línea para que valga la plantilla)."""
    from . import rptconf
    t = telemetria(cfg)
    if not t["disponible"]:
        raise ValueError(t["motivo"])
    if apagar == t["apagado"]:
        return t
    nodo = t["nodo"]
    with rptconf._lock:
        with open(rptconf.RPT_CONF, encoding="utf-8", errors="surrogateescape", newline="") as f:
            original = f.read()
        eol = "\r\n" if "\r\n" in original else "\n"
        lineas = original.splitlines()
        secs = rptconf.parse(original)
        propio = secs[nodo]["claves"].get("telemdefault")
        if apagar:
            settings.save({"cxa_telem_antes": json.dumps({"propio": propio})})
            rptconf.poner(lineas, nodo, "telemdefault", "0")
        else:
            try:
                antes = json.loads(cfg.get("cxa_telem_antes") or "{}").get("propio")
            except ValueError:
                antes = None
            if antes in (None, "0"):
                rptconf.poner(lineas, nodo, "telemdefault", None)      # que valga la plantilla
                if (rptconf._valor(rptconf.parse(eol.join(lineas)), nodo, "telemdefault")[0] or "").strip() == "0":
                    rptconf.poner(lineas, nodo, "telemdefault", "1")   # la plantilla también lo apagaba
            else:
                rptconf.poner(lineas, nodo, "telemdefault", antes)
        texto = eol.join(lineas) + (eol if original.endswith(("\n", "\r")) else "")
        if texto != original:
            copia = rptconf._escribir(texto)
            log.info("Anuncio de conexión de ASL %s (telemdefault en [%s]; copia: %s)",
                     "apagado" if apagar else "encendido", nodo, copia)
    return telemetria(cfg)
