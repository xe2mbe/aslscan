"""
ASLSCAN — tonos de cortesía en rpt.conf (AllStarLink / HamVOIP).

Lee y cambia solo esto:
  · los tonos ctN de la sección de telemetría del nodo (la que dice su
    `telemetry =`; en ASL3 [telemetry], en HamVOIP [telemetry58788]);
  · remotetx y remotemon, en esa misma sección: el tono que suena al soltar el
    PTT cuando el nodo ESTÁ ENLAZADO (en transceptor / solo en monitor). Con
    enlaces app_rpt usa estos y no unlinkedct;
  · cuál ctN usa el nodo: unlinkedct (sin enlaces), linkunkeyct (al soltar
    alguien que llega por un enlace) y remotect (base remota enlazada);
  · encender / apagar, en la sección del nodo: nounkeyct (sin tono de cortesía),
    telemdefault (telemetría 0/1/2), holdofftelem y el volumen de la
    telemetría (telemnomdb, telemduckdb);
  · dos tiempos: unkeywait (pausa entre que sueltas el PTT y el tono, en la
    sección de `wait_times =` del nodo) y hangtime (cuánto se queda arriba el
    transmisor después, en la sección del nodo).

Cada cambio guarda antes una copia de rpt.conf (rpt.conf.aslscan-FECHA, se
conservan las últimas 10) y cambia solo esos renglones, respetando los
comentarios. Asterisk lee rpt.conf al arrancar: los cambios se aplican al
reiniciarlo (en ASL3 con `systemctl restart asterisk`; nunca `rpt restart`,
que corrompe app_rpt). Si después de reiniciar el nodo no aparece, se
regresa la copia y se vuelve a reiniciar.
"""
import datetime as dt
import logging
import os
import re
import shutil
import subprocess
import threading
import time

from . import backends

log = logging.getLogger("aslscan.rptconf")

RPT_CONF = "/etc/asterisk/rpt.conf"
GUARDAR = 10
USOS = ("unlinkedct", "linkunkeyct", "remotect")
ENLACE = ("remotetx", "remotemon")      # tonos directos (no ctN) de la sección de telemetría
# Lo que suena si remotetx / remotemon no están en ninguna sección (tele_defs de app_rpt, igual en ASL2/HamVOIP y ASL3)
ENLACE_FABRICA = {"remotetx": "|t(2000,0,75,2048)(0,0,75,0)(1600,0,75,2048)", "remotemon": "|t(1600,0,75,2048)"}
# (clave, dónde va, mínimo, máximo) — ms
TIEMPOS = {"unkeywait": ("espera", 50, 5000), "hangtime": ("nodo", 0, 10000)}   # app_rpt no acepta unkeywait < 50
# Encender / apagar, en la sección del nodo: (tipo, mínimo, máximo)
#   nounkeyct     1 = sin tono de cortesía (ni su pausa)
#   telemdefault  0 = telemetría apagada · 1 = encendida · 2 = solo un rato después de un comando
#   holdofftelem  1 = esperar a que no haya nadie hablando para dar la telemetría
#   telemnomdb / telemduckdb  volumen de la telemetría y cuánto baja mientras alguien habla (dB)
INTERRUPTORES = {"nounkeyct": ("sino", 0, 1), "telemdefault": ("num", 0, 2), "holdofftelem": ("sino", 0, 1),
                 "telemnomdb": ("num", -30, 10), "telemduckdb": ("num", -60, 0),
                 "duplex": ("num", 0, 4)}    # tipo de nodo: se edita en Ajustes → Nodo
# Lo que usa app_rpt cuando la clave no está escrita en ninguna sección (app_rpt.c de ASL2 / HamVOIP;
# rpt_config.c y app_rpt.h de ASL3 cambian el volumen de la telemetría).
FABRICA = {"nounkeyct": 0, "telemdefault": 1, "holdofftelem": 0, "telemnomdb": 0, "telemduckdb": -9,
           "unkeywait": 1000, "hangtime": 5000, "duplex": 2}
FABRICA_ASL3 = dict(FABRICA, telemnomdb=-3, telemduckdb=-15)
_sabor = []


def fabrica():
    if not _sabor:
        _sabor.append(backends.detect_flavor())
    return FABRICA_ASL3 if _sabor[0] == "asl3" else FABRICA


CT_RX = re.compile(r"^ct(\d{1,2})$")
SEG_RX = re.compile(r"\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)")
MAX_SEG = 12
HDR_RX = re.compile(r"^\s*\[([^\]]+)\]\s*(?:\(([^)]*)\))?")
KEY_RX = re.compile(r"^\s*([A-Za-z0-9_]+)\s*=>?\s*(.*?)\s*$")

_lock = threading.Lock()
_euid = getattr(os, "geteuid", lambda: 1000)
SEGURO = RPT_CONF + ".aslscan-seguro"     # la configuración con la que corría Asterisk antes de los cambios
_aplicar = {"estado": "", "mensaje": "", "t": 0.0}


# ── Leer ─────────────────────────────────────────────────────────────────────
def _sin_comentario(linea):
    # en rpt.conf el «;» empieza un comentario (los tonos no lo usan)
    i = linea.find(";")
    return linea if i < 0 else linea[:i]


def parse(texto):
    """{sección: {"plantillas": [...], "es_plantilla": bool, "claves": {k: v}}} (primera aparición manda)."""
    secs, cur = {}, None
    for ln in texto.splitlines():
        s = _sin_comentario(ln).strip()
        if not s or s.startswith("#"):
            continue
        m = HDR_RX.match(s)
        if m:
            name = m.group(1).strip()
            opts = [x.strip() for x in (m.group(2) or "").split(",") if x.strip()]
            cur = secs.setdefault(name, {"plantillas": [x for x in opts if x not in ("!", "+")],
                                         "es_plantilla": "!" in opts, "claves": {}})
            continue
        m = KEY_RX.match(s)
        if m and cur is not None:
            cur["claves"].setdefault(m.group(1).lower(), m.group(2))
    return secs


def _valor(secs, seccion, clave, _visto=None):
    """Valor efectivo de una clave: la sección y luego sus plantillas. (valor, sección donde está)."""
    _visto = _visto or set()
    if seccion in _visto or seccion not in secs:
        return None, None
    _visto.add(seccion)
    s = secs[seccion]
    if clave in s["claves"]:
        return s["claves"][clave], seccion
    for t in s["plantillas"]:
        v, donde = _valor(secs, t, clave, _visto)
        if v is not None:
            return v, donde
    return None, None


def _nota(texto):
    """Nombre de un tono para el comentario de rpt.conf: una línea, sin «;», hasta 40 caracteres."""
    return " ".join(str(texto or "").replace(";", " ").split())[:40]


def poner_nota(lineas, seccion, clave, nota):
    """Cambia (o quita, con nota vacía) el comentario del renglón «clave = valor» de la sección."""
    ini, fin = _rango(lineas, seccion)
    for i in range(ini + 1, fin):
        base = _sin_comentario(lineas[i])
        m = KEY_RX.match(base)
        if m and m.group(1).lower() == clave:
            lineas[i] = base.rstrip() + ("    ; " + nota if nota else "")
            return


def _comentarios(texto):
    """{sección: {clave: comentario}} de los renglones «clave = valor ; comentario» (p. ej. «; NEXTEL»)."""
    out, cur = {}, None
    for ln in texto.splitlines():
        m = HDR_RX.match(_sin_comentario(ln).strip())
        if m:
            cur = m.group(1).strip()
            continue
        i = ln.find(";")
        if cur is None or i < 0:
            continue
        m = KEY_RX.match(ln[:i])
        if m and m.group(2):
            out.setdefault(cur, {}).setdefault(m.group(1).lower(), " ".join(ln[i + 1:].replace(";", " ").split())[:60])
    return out


def segmentos(valor):
    """«|t(f1,f2,ms,amp)(…)» → [[f1, f2, ms, amp], …]; None si no es un tono (p. ej. un archivo de sonido)."""
    v = (valor or "").strip()
    if not v.startswith("|t"):
        return None
    cuerpo = v[2:].strip()
    segs = [[int(x) for x in m.groups()] for m in SEG_RX.finditer(cuerpo)]
    if not segs or SEG_RX.sub("", cuerpo).strip():
        return None
    return segs


def tono_texto(segs):
    return "|t" + "".join("({},{},{},{})".format(*s) for s in segs)


def validar_segmentos(segs):
    if not isinstance(segs, list) or not 1 <= len(segs) <= MAX_SEG:
        raise ValueError("Cada tono lleva de 1 a {} pitidos".format(MAX_SEG))
    out = []
    for s in segs:
        try:
            f1, f2, ms, amp = [int(float(x)) for x in s]
        except (TypeError, ValueError):
            raise ValueError("Valores inválidos en un tono")
        if not (0 <= f1 <= 4000 and 0 <= f2 <= 4000):
            raise ValueError("Las frecuencias van de 0 a 4000 Hz (0 = silencio)")
        if not 10 <= ms <= 5000:
            raise ValueError("Cada pitido dura de 10 a 5000 ms")
        if not 0 <= amp <= 16384:
            raise ValueError("El volumen (amplitud) va de 0 a 16384")
        out.append([f1, f2, ms, amp])
    return out


def _nodo(cfg):
    return str(cfg.get("node") or backends.detect_asl_node() or "")


def estado(cfg):
    """Lo que muestra la página."""
    base = {"disponible": False, "archivo": RPT_CONF, "aplicando": dict(_aplicar)}
    if backends.kind(cfg) != "asl":
        return dict(base, motivo="Solo en nodos AllStarLink / HamVOIP")
    try:
        with open(RPT_CONF, encoding="utf-8", errors="replace") as f:
            texto = f.read()
        secs = parse(texto)
        notas = _comentarios(texto)
    except OSError as e:
        return dict(base, motivo="No pude leer {}: {}".format(RPT_CONF, e))
    nodo = _nodo(cfg)
    if nodo not in secs:
        return dict(base, motivo="No encontré la sección [{}] en rpt.conf".format(nodo))
    tel, _ = _valor(secs, nodo, "telemetry")
    tel = (tel or "telemetry").strip()
    if tel not in secs:
        return dict(base, motivo="No encontré la sección de telemetría [{}] en rpt.conf".format(tel))
    # Tonos: los de las plantillas primero, los de la sección los reemplazan
    tonos, cadena, visto, pend = {}, [], set(), [tel]
    while pend:
        s = pend.pop(0)
        if s in visto or s not in secs:
            continue
        visto.add(s)
        cadena.append(s)
        pend.extend(secs[s]["plantillas"])
    for s in reversed(cadena):
        for k, v in secs[s]["claves"].items():
            if CT_RX.match(k) or k in ENLACE:
                tonos[k] = {"nombre": k, "valor": v, "segmentos": segmentos(v), "propio": s == tel, "de": s,
                            "nota": notas.get(s, {}).get(k, "") or (tonos.get(k) or {}).get("nota", ""),
                            "enlace": k in ENLACE}
    for k in ENLACE:
        if k not in tonos:       # no está escrito: app_rpt da su tono de fábrica, la página lo tiene que decir
            v = ENLACE_FABRICA[k]
            tonos[k] = {"nombre": k, "valor": v, "segmentos": segmentos(v), "propio": False, "de": "", "nota": "",
                        "enlace": True, "fabrica": True}
    lista = sorted(tonos.values(), key=lambda t: (0, ENLACE.index(t["nombre"])) if t["enlace"]
                   else (1, int(CT_RX.match(t["nombre"]).group(1))))
    uso = {}
    for k in USOS:
        v, donde = _valor(secs, nodo, k)
        uso[k] = {"valor": (v or "").strip(), "propio": donde == nodo, "de": donde or ""}
    esp, _ = _valor(secs, nodo, "wait_times")
    esp = (esp or "").strip()
    tiempos = {}
    for k, (donde, lo, hi) in TIEMPOS.items():
        sec = nodo if donde == "nodo" else esp
        if sec not in secs:
            continue
        v, de = _valor(secs, sec, k)
        try:
            v = int(float((v or "").strip()))
        except ValueError:
            v = None
        tiempos[k] = {"valor": v, "propio": de == sec, "de": de or "", "seccion": sec, "min": lo, "max": hi,
                      "fabrica": fabrica().get(k)}
    inter = {}
    for k, (tipo, lo, hi) in INTERRUPTORES.items():
        v, de = _valor(secs, nodo, k)
        v = (v or "").strip()
        if tipo == "sino" and v:
            n = 1 if v.lower() in ("1", "yes", "y", "true", "on") else 0
        else:
            try:
                n = int(float(v)) if v else None
            except ValueError:
                n = None
        inter[k] = {"valor": n, "texto": v, "propio": de == nodo, "de": de or "", "seccion": nodo, "min": lo, "max": hi,
                    "fabrica": fabrica().get(k)}
    return dict(base, disponible=True, nodo=nodo, seccion_telemetria=tel, seccion_espera=esp if esp in secs else "",
                tonos=lista, uso=uso, tiempos=tiempos, interruptores=inter,
                pendiente=pendiente(), puede_aplicar=bool(_comando_reinicio()))


# ── Escribir ─────────────────────────────────────────────────────────────────
def _rango(lineas, seccion):
    """(inicio, fin) de la PRIMERA aparición de [seccion]: inicio = renglón del encabezado."""
    ini = None
    for i, ln in enumerate(lineas):
        m = HDR_RX.match(_sin_comentario(ln).strip())
        if m:
            if ini is not None:
                return ini, i
            if m.group(1).strip() == seccion:
                ini = i
    if ini is None:
        raise ValueError("No encontré la sección [{}]".format(seccion))
    return ini, len(lineas)


def _renglones(lineas, ini, fin, clave):
    out = []
    for i in range(ini + 1, fin):
        m = KEY_RX.match(_sin_comentario(lineas[i]))
        if m and m.group(1).lower() == clave:
            out.append(i)
    return out


def poner(lineas, seccion, clave, valor):
    """Cambia (o agrega) «clave = valor» dentro de la sección; valor None la quita.
    Si la clave está repetida en la sección se deja solo un renglón: con dos, la página y Asterisk
    podrían leer valores distintos."""
    ini, fin = _rango(lineas, seccion)
    idx = _renglones(lineas, ini, fin, clave)
    for i in reversed(idx[1:]):
        del lineas[i]
    if idx:
        i = idx[0]
        if valor is None:
            del lineas[i]
            return
        com = lineas[i][len(_sin_comentario(lineas[i])):]
        lineas[i] = "{} = {}{}".format(clave, valor, ("    " + com.strip()) if com.strip() else "")
        return
    if valor is None:
        return
    pos = ini + 1           # después del último renglón con clave de la sección
    for i in range(ini + 1, fin):
        if KEY_RX.match(_sin_comentario(lineas[i])):
            pos = i + 1
    lineas.insert(pos, "{} = {}".format(clave, valor))


def _respaldar():
    d = os.path.dirname(RPT_CONF)
    dest = "{}.aslscan-{}".format(RPT_CONF, dt.datetime.now().strftime("%Y%m%d_%H%M%S"))
    shutil.copy2(RPT_CONF, dest)
    viejos = sorted(f for f in os.listdir(d) if f.startswith(os.path.basename(RPT_CONF) + ".aslscan-"))
    for f in viejos[:-GUARDAR]:
        try:
            os.remove(os.path.join(d, f))
        except OSError:
            pass
    return dest


def _escribir(texto):
    """Escribe rpt.conf (con _lock tomado): guarda la configuración cargada en Asterisk, una copia
    con fecha y cambia el archivo de un jalón. Devuelve la ruta de la copia."""
    if not pendiente() or not _seguro_vale(_asterisk_arranque()):
        # lo que Asterisk tiene cargado: a esto se regresa si algo falla (su fecha es la de la copia)
        shutil.copyfile(RPT_CONF, SEGURO)
        shutil.copymode(RPT_CONF, SEGURO)
    copia = _respaldar()
    tmp = RPT_CONF + ".aslscan-tmp"
    with open(tmp, "w", encoding="utf-8", errors="surrogateescape", newline="") as f:
        f.write(texto)              # surrogateescape: lo que no es UTF-8 (comentarios en Latin-1) queda igual
    shutil.copymode(RPT_CONF, tmp)
    os.replace(tmp, RPT_CONF)
    return copia


def guardar(cfg, tonos, uso, borrar=None, tiempos=None, interruptores=None, notas=None):
    """tonos: {ctN: [[f1,f2,ms,amp],…]}; uso: {unlinkedct: "ctN"|""}; borrar: [ctN] propios a quitar."""
    st = estado(cfg)
    if not st["disponible"]:
        raise ValueError(st.get("motivo") or "No disponible")
    nodo, tel = st["nodo"], st["seccion_telemetria"]
    existentes = {t["nombre"] for t in st["tonos"]}
    nuevos = {}
    for nombre, segs in (tonos or {}).items():
        nombre = str(nombre).lower()
        if nombre not in ENLACE and (not CT_RX.match(nombre) or not 1 <= int(nombre[2:]) <= 99):
            raise ValueError("Nombre de tono inválido: {} (usa ct1 a ct99)".format(nombre))
        if nombre in ENLACE and not segs:
            # «ninguno»: la línea vacía. Sin la línea app_rpt usaría su tono de fábrica (o el de la plantilla).
            nuevos[nombre] = ""
            continue
        nuevos[nombre] = tono_texto(validar_segmentos(segs))
    quitar = [str(b).lower() for b in (borrar or [])]
    if any(q in ENLACE for q in quitar):
        raise ValueError("Los tonos de cuando el nodo está enlazado no se pueden borrar")
    disponibles = ((existentes | set(nuevos)) - set(quitar)) - set(ENLACE)
    cambios_uso = {}
    for k, v in (uso or {}).items():
        if k not in USOS:
            continue
        v = str(v or "").strip().lower()
        if v == (st["uso"][k]["valor"] or "").lower():
            continue                 # sin cambio: no se revisa (puede venir a mano con un tono que no existe)
        if v and v not in disponibles:
            raise ValueError("El tono {} no existe".format(v))
        cambios_uso[k] = v
    cambios_t = {}
    for k, v in (tiempos or {}).items():
        if k not in TIEMPOS or k not in st["tiempos"] or v is None or v == "":
            continue                 # vacío: no está escrito en rpt.conf y no se escribe
        _d, lo, hi = TIEMPOS[k]
        try:
            v = int(float(v))
        except (TypeError, ValueError):
            raise ValueError("Valor inválido en {}".format(k))
        if v == st["tiempos"][k]["valor"]:
            continue                 # sin cambio: no se revisa (puede venir a mano fuera de rango)
        if not lo <= v <= hi:
            raise ValueError("{} va de {} a {} ms".format(k, lo, hi))
        cambios_t[k] = v
    cambios_i = {}
    for k, v in (interruptores or {}).items():
        if k not in INTERRUPTORES or v is None or v == "":
            continue                 # vacío: no está escrito en rpt.conf y no se escribe
        _t, lo, hi = INTERRUPTORES[k]
        try:
            v = int(float(v))
        except (TypeError, ValueError):
            raise ValueError("Valor inválido en {}".format(k))
        if v == st["interruptores"][k]["valor"]:
            continue                 # sin cambio: no se revisa (puede venir a mano fuera de rango)
        if not lo <= v <= hi:
            raise ValueError("{} va de {} a {}".format(k, lo, hi))
        cambios_i[k] = v
    for q in quitar:
        t = next((x for x in st["tonos"] if x["nombre"] == q), None)
        if not t or not t["propio"]:
            raise ValueError("Solo se pueden borrar los tonos que agregaste ({} es de la plantilla)".format(q))
        en_uso = [k for k in USOS if (cambios_uso.get(k, st["uso"][k]["valor"]) or "").lower() == q]
        if en_uso:
            raise ValueError("No puedes borrar {}: está en uso".format(q))
    with _lock:
        with open(RPT_CONF, encoding="utf-8", errors="surrogateescape", newline="") as f:
            original = f.read()
        eol = "\r\n" if "\r\n" in original else "\n"
        lineas = original.splitlines()
        for nombre, txt in nuevos.items():
            nota = _nota((notas or {}).get(nombre))
            nuevo = nombre not in existentes
            poner(lineas, tel, nombre, txt + ("    ; " + nota if nota and nuevo else ""))
        for q in quitar:
            poner(lineas, tel, q, None)
        for nombre, nota in (notas or {}).items():
            t = next((x for x in st["tonos"] if x["nombre"] == nombre), None)
            if not t or nombre in quitar or _nota(nota) == (t.get("nota") or ""):
                continue
            # en la sección donde está el renglón que vale (la del nodo si se acaba de cambiar)
            poner_nota(lineas, tel if nombre in nuevos else t["de"], nombre, _nota(nota))
        for k, v in cambios_uso.items():
            poner(lineas, nodo, k, v or None)
            if not v and (_valor(parse(eol.join(lineas)), nodo, k)[0] or "").strip():
                # la plantilla trae un tono: «ninguno» tiene que quedar escrito, vacío, en la sección del nodo
                poner(lineas, nodo, k, "")
        for k, v in cambios_t.items():
            poner(lineas, nodo if TIEMPOS[k][0] == "nodo" else st["seccion_espera"], k, str(v))
        for k, v in cambios_i.items():
            poner(lineas, nodo, k, str(v))
        texto = eol.join(lineas) + (eol if original.endswith(("\n", "\r")) else "")
        if texto == original:
            return estado(cfg)
        solo_nombres = parse(texto) == parse(original)
        # Revisión: lo escrito se vuelve a leer igual
        secs = parse(texto)
        for nombre, txt in nuevos.items():
            assert _valor(secs, tel, nombre)[0] == txt, nombre
        mtime = os.path.getmtime(RPT_CONF)
        copia = _escribir(texto)
        if solo_nombres:
            # solo cambiaron comentarios: Asterisk no tiene nada nuevo que leer, que no pida reiniciar
            os.utime(RPT_CONF, (time.time(), mtime))
    log.info("Tonos guardados en rpt.conf (copia anterior: %s): %s%s%s", os.path.basename(copia),
             ", ".join(sorted(nuevos)) or "-", "; quitados " + ", ".join(quitar) if quitar else "",
             ("; uso " + ", ".join("{}={}".format(k, v or "ninguno") for k, v in cambios_uso.items()) if cambios_uso else "") +
             ("; tiempos " + ", ".join("{}={}".format(k, v) for k, v in cambios_t.items()) if cambios_t else "") +
             ("; " + ", ".join("{}={}".format(k, v) for k, v in cambios_i.items()) if cambios_i else ""))
    if "telemdefault" in cambios_i:
        from . import settings
        settings.save({"cxa_telem_antes": ""})    # ya no aplica lo que guardó «Avisos de conexión»
    return estado(cfg)


# ── Aplicar (reiniciar Asterisk) ─────────────────────────────────────────────
def silenciar(cfg, apagar):
    """«Silenciar todos los tonos»: nounkeyct = 1 (el de tu radio: sin enlaces y enlazado) y linkunkeyct vacío
    (el de cuando suelta alguien que llega por un enlace: nounkeyct no lo apaga, y si se borra la línea vuelve
    el de la plantilla). Recuerda el linkunkeyct que había para regresarlo con apagar=False."""
    import json
    from . import settings
    st = estado(cfg)
    if not st["disponible"]:
        raise ValueError(st.get("motivo") or "No disponible")
    nodo = st["nodo"]
    u = st["uso"]["linkunkeyct"]
    with _lock:
        with open(RPT_CONF, encoding="utf-8", errors="surrogateescape", newline="") as f:
            original = f.read()
        eol = "\r\n" if "\r\n" in original else "\n"
        lineas = original.splitlines()
        if apagar:
            poner(lineas, nodo, "nounkeyct", "1")
            poner(lineas, nodo, "linkunkeyct", "")
        else:
            antes = json.loads(cfg.get("ct_silencio_antes") or "{}")
            poner(lineas, nodo, "nounkeyct", "0")
            if not u["valor"]:          # sigue vacío: regresar el que había (o el de la plantilla)
                poner(lineas, nodo, "linkunkeyct", None)
                hereda = (_valor(parse(eol.join(lineas)), nodo, "linkunkeyct")[0] or "").strip()
                v = (antes.get("valor") or "").strip()
                if v and (antes.get("propio") or hereda != v):
                    poner(lineas, nodo, "linkunkeyct", v)
        texto = eol.join(lineas) + (eol if original.endswith(("\n", "\r")) else "")
        copia = _escribir(texto) if texto != original else None
    if apagar and u["valor"]:
        settings.save({"ct_silencio_antes": json.dumps({"valor": u["valor"], "propio": u["propio"]})})
    elif not apagar:
        settings.save({"ct_silencio_antes": ""})
    log.info("Tonos de cortesía %s (copia anterior: %s)", "silenciados (nounkeyct=1, linkunkeyct vacío)" if apagar
             else "regresados", os.path.basename(copia) if copia else "sin cambios")
    return estado(cfg)


def _seguro_vale(arranque):
    """¿SEGURO se guardó después de que arrancó Asterisk? Si alguien lo reinició por fuera de ASLSCAN, la copia
    quedó vieja y no es la configuración con la que corre."""
    try:
        return arranque is None or os.path.getmtime(SEGURO) > arranque
    except OSError:
        return False


def _asterisk_arranque():
    """Hora (epoch) en que arrancó Asterisk, o None."""
    try:
        r = subprocess.run([backends.asterisk_bin(), "-rx", "core show uptime seconds"],
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=8)
        m = re.search(r"System uptime:\s*(\d+)", r.stdout.decode(errors="ignore"))
        return time.time() - int(m.group(1)) if m else None
    except Exception:
        return None


_pend = {"t": 0.0, "v": False, "mtime": None}
PEND_CACHE = 15           # s: la franja de la página pregunta seguido; no llamar a Asterisk cada vez


def pendiente(fresco=True):
    """¿rpt.conf cambió después de que arrancó Asterisk? (lo editó ASLSCAN o alguien a mano)
    Lo guardado vale solo mientras rpt.conf no cambie: justo después de guardar un código se vuelve a revisar."""
    try:
        mtime = os.path.getmtime(RPT_CONF)
    except OSError:
        return False
    if not fresco and mtime == _pend["mtime"] and time.time() - _pend["t"] < PEND_CACHE:
        return _pend["v"]
    t = _asterisk_arranque()
    v = t is not None and mtime > t + 2
    _pend.update(t=time.time(), v=v, mtime=mtime)
    return v


def resumen(cfg):
    """Para la franja de todas las pestañas y la salud: ¿hay cambios sin aplicar, se pueden aplicar desde aquí
    y cómo va la última vez que se aplicaron?"""
    if backends.kind(cfg) != "asl" or not os.path.exists(RPT_CONF):
        return {"disponible": False}
    ap = dict(_aplicar)
    if ap.get("estado") in ("ok", "error") and time.time() - (ap.get("t") or 0) > 600:
        ap = {}                  # el resultado de la última vez se deja de mostrar a los 10 min
    return {"disponible": True, "pendiente": pendiente(fresco=False), "puede": bool(_comando_reinicio()),
            "aplicando": ap}


def _astres():
    """astres.sh de HamVOIP, donde esté."""
    for p in (shutil.which("astres.sh"), "/usr/local/sbin/astres.sh", "/usr/sbin/astres.sh",
              "/usr/local/bin/astres.sh", "/usr/bin/astres.sh"):
        if p and os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


def _comando_reinicio():
    servicio = any(os.path.exists(p) for p in ("/etc/systemd/system/asterisk.service",
                                                 "/lib/systemd/system/asterisk.service",
                                                 "/usr/lib/systemd/system/asterisk.service"))
    # HamVOIP: Asterisk no es servicio de systemd y se reinicia con astres.sh (el programa corre como root).
    # Un ASL3 migrado puede conservar un astres.sh viejo: ahí manda el servicio.
    astres = None if servicio else _astres()
    if astres:
        return [astres] if _euid() == 0 else None
    if not servicio and not shutil.which("systemctl"):
        return None
    sc = shutil.which("systemctl") or "/usr/bin/systemctl"
    if _euid() == 0:
        return [sc, "restart", "asterisk"]
    return ["sudo", "-n", sc, "restart", "asterisk"]


def _nodo_arriba(nodo, espera=45):
    fin = time.time() + espera
    while time.time() < fin:
        time.sleep(3)
        try:
            r = subprocess.run([backends.asterisk_bin(), "-rx", "rpt localnodes"],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=8)
            if re.search(r"^\s*{}\s*$".format(re.escape(nodo)), r.stdout.decode(errors="ignore"), re.M):
                return True
        except Exception:
            pass
    return False


def _reiniciar():
    cmd = _comando_reinicio()
    if not cmd:
        raise RuntimeError("Este nodo no permite reiniciar Asterisk desde la página")
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=90)
    if r.returncode != 0:
        raise RuntimeError("No se pudo reiniciar Asterisk: {}".format(r.stdout.decode(errors="ignore").strip()[-200:]
                                                                     or r.returncode))


def aplicar(cfg, usuario):
    """Reinicia Asterisk en segundo plano; si el nodo no vuelve, regresa la copia anterior."""
    if _aplicar["estado"] == "aplicando":
        raise ValueError("Ya se está aplicando")
    if not _comando_reinicio():
        raise ValueError("Este nodo no permite reiniciar Asterisk desde la página")
    nodo = _nodo(cfg)
    _aplicar.update(estado="aplicando", mensaje="Reiniciando Asterisk…", t=time.time())

    def work():
        try:
            # Nunca a media transmisión: si hay un anuncio al aire, espera a que termine (hasta 10 min)
            from . import anuncios
            fin = time.time() + 600
            while anuncios.emisor.al_aire() and time.time() < fin:
                _aplicar.update(mensaje="Esperando a que termine el anuncio al aire…")
                time.sleep(2)
            if anuncios.emisor.al_aire():
                raise RuntimeError("Hay un anuncio al aire desde hace más de 10 min: no reinicié Asterisk")
            _aplicar.update(mensaje="Reiniciando Asterisk…")
            seguro = os.path.exists(SEGURO) and _seguro_vale(_asterisk_arranque())     # antes de reiniciarlo
            log.warning("%s reinicia Asterisk para aplicar los cambios de rpt.conf", usuario)
            _reiniciar()
            if _nodo_arriba(nodo):
                _aplicar.update(estado="ok", mensaje="Listo: Asterisk reinició con los cambios", t=time.time())
                _pend.update(t=0.0)
                try:
                    os.remove(SEGURO)
                except OSError:
                    pass
                return
            if not seguro:
                raise RuntimeError("El nodo {} no volvió después de reiniciar y no hay copia para regresar".format(nodo))
            _respaldar()                # lo que se quita puede traer cambios hechos a mano
            shutil.copyfile(SEGURO, RPT_CONF)
            log.error("El nodo %s no volvió: se regresó la configuración anterior", nodo)
            _reiniciar()
            ok = _nodo_arriba(nodo)
            _aplicar.update(estado="error", t=time.time(), mensaje=(
                "El nodo no volvió con los cambios: se regresó la configuración anterior{}".format(
                    "" if ok else ", pero el nodo sigue sin aparecer; revisa Asterisk")))
        except Exception as e:
            log.exception("Aplicar cambios de rpt.conf")
            _aplicar.update(estado="error", mensaje=str(e), t=time.time())
    threading.Thread(target=work, daemon=True, name="aslscan-aplicar").start()
    _pend.update(t=0.0)
    return dict(_aplicar)
