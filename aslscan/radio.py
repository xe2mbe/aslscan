"""
ASLSCAN — Ajustes → Radio: la interfaz USB del nodo (simpleusb.conf, chan_simpleusb).

Solo para nodos cuyo rxchannel es SimpleUSB/<nombre>. En ASL3 el driver deja
cambiar estos valores EN VIVO y él mismo los guarda en la sección [<nombre>]
de simpleusb.conf (conserva los comentarios); no hace falta reiniciar Asterisk:

  · niveles:   susb tune rx|txa|txb N            (rxmixerset, txmixaset, txmixbset; 0–999)
  · audio:     susb tune menu-support m|n|o|p|q  0/1
               (rxboost, preemphasis, deemphasis, plfilter, invertptt)
  · COS/CTCSS: susb tune menu-support r|s N      (carrierfrom, ctcssfrom; por índice del driver)
  · retardos:  susb tune menu-support t|u N      (rxondelay, txoffdelay; en cuadros de 20 ms)
  · guardar:   susb tune save

Antes de cada cambio se guarda una copia de simpleusb.conf (simpleusb.conf.aslscan-FECHA,
las últimas 10). Después de guardar se vuelve a leer el archivo: si algún valor no
quedó como se pidió, se regresan los anteriores y se avisa.

Lo demás (devstr, serial, eeprom, hdwtype, clipledgpio, legacyaudioscaling y el
duplex de rpt.conf) solo se muestra.
"""
import datetime as dt
import logging
import os
import re
import shutil
import threading

from . import backends, rptconf

log = logging.getLogger("aslscan.radio")

SUSB_CONF = "/etc/asterisk/simpleusb.conf"
GUARDAR = 10
_lock = threading.Lock()

NIVELES = {"rxmixerset": "rx", "txmixaset": "txa", "txmixbset": "txb"}
SINO = {"rxboost": "m", "preemphasis": "n", "deemphasis": "o", "plfilter": "p", "invertptt": "q"}
# índices de los arreglos de nombres del driver (cd_signal_type / sd_signal_type de chan_simpleusb)
ORIGEN = {
    "carrierfrom": ("r", {"no": 0, "usb": 3, "usbinvert": 4}),
    "ctcssfrom": ("s", {"no": 0, "usb": 1, "usbinvert": 2}),
}
RETARDOS = {"rxondelay": "t", "txoffdelay": "u"}
MAX_CUADROS = 500                        # 10 s (el driver acepta hasta 60 s)
SOLO_VER = ("devstr", "serial", "eeprom", "hdwtype", "clipledgpio", "legacyaudioscaling")
# valores que pone el driver si la clave no está en ningún lado
DEFECTO = {"rxmixerset": "500", "txmixaset": "500", "txmixbset": "500", "rxboost": "no", "preemphasis": "no",
           "deemphasis": "no", "plfilter": "no", "invertptt": "no", "carrierfrom": "usb", "ctcssfrom": "usb",
           "rxondelay": "0", "txoffdelay": "0"}


def _sino(v):
    return str(v or "").strip().lower() in ("yes", "y", "1", "true", "on", "si", "sí")


def _entero(v, defecto=0):
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return defecto


def _canal(cfg):
    """(nodo, dispositivo SimpleUSB o "") según el rxchannel del nodo en rpt.conf."""
    nodo = rptconf._nodo(cfg)
    try:
        with open(rptconf.RPT_CONF, encoding="utf-8", errors="replace") as f:
            secs = rptconf.parse(f.read())
    except OSError:
        return nodo, "", None, {}
    rx, _ = rptconf._valor(secs, nodo, "rxchannel")
    m = re.match(r"^\s*simpleusb/([^\s,;]+)", rx or "", re.I)
    dup, _ = rptconf._valor(secs, nodo, "duplex")
    return nodo, (m.group(1) if m else ""), (rx or "").strip(), {"duplex": (dup or "").strip()}


def _leer():
    with open(SUSB_CONF, encoding="utf-8", errors="replace") as f:
        return rptconf.parse(f.read())


def _tune(dev):
    """ASL2 y HamVOIP guardan los niveles (y devstr) en simpleusb_tune_<dispositivo>.conf, no en simpleusb.conf.
    {clave: valor} o {} (en ASL3 ese archivo ya no se usa)."""
    ruta = os.path.join(os.path.dirname(SUSB_CONF), "simpleusb_tune_{}.conf".format(dev))
    try:
        with open(ruta, encoding="utf-8", errors="replace") as f:
            secs = rptconf.parse(f.read())
    except OSError:
        return {}
    claves = (secs.get(dev) or {}).get("claves") or {}
    return {k: v for k, v in claves.items() if k in NIVELES or k in ("devstr", "serial")}


def _valores(secs, dev):
    out = {}
    for k in list(DEFECTO) + list(SOLO_VER):
        v, donde = rptconf._valor(secs, dev, k)
        out[k] = {"valor": (v if v is not None else DEFECTO.get(k, "")).strip(),
                  "propio": donde == dev, "de": donde or ""}
    if backends.detect_flavor() != "asl3":
        for k, v in _tune(dev).items():
            out[k] = {"valor": v.strip(), "propio": True, "de": "simpleusb_tune_{}.conf".format(dev)}
    return out


def _normal(k, v):
    """Valor del archivo → valor para la página."""
    if k in NIVELES:
        return _entero(v, 500)
    if k in SINO:
        return _sino(v)
    if k in RETARDOS:
        return _entero(v, 0)
    return str(v or "").strip().lower()


def _asterisk_cli():
    return backends._rx("susb active", timeout=6)


def estado(cfg):
    base = {"disponible": False, "archivo": SUSB_CONF}
    if backends.kind(cfg) != "asl":
        return dict(base, motivo="Solo en nodos AllStarLink")
    nodo, dev, rx, extra = _canal(cfg)
    if not dev:
        return dict(base, motivo="El nodo {} no usa una interfaz SimpleUSB (rxchannel = {}). Esta pestaña solo sirve con SimpleUSB."
                    .format(nodo or "?", rx or "—"))
    try:
        secs = _leer()
    except OSError as e:
        return dict(base, motivo="No pude leer {}: {}".format(SUSB_CONF, e))
    if dev not in secs:
        return dict(base, motivo="No encontré la sección [{}] en {}".format(dev, SUSB_CONF))
    vals = _valores(secs, dev)
    editable = backends.detect_flavor() == "asl3"
    activo, motivo_vivo = "", ""
    if editable:
        try:
            rc, out = _asterisk_cli()
            if rc != 0:
                editable, motivo_vivo = False, "Asterisk no respondió: " + out[:200]
            else:
                activo = (out.splitlines() or [""])[-1][:120]
        except Exception as e:
            editable, motivo_vivo = False, "No pude hablar con Asterisk: {}".format(e)
    else:
        motivo_vivo = ("Aquí solo se puede ver. Para cambiar estos valores en vivo hace falta AllStarLink 3; "
                       "en este nodo usa simpleusb-tune-menu en la terminal.")
    return dict(base, disponible=True, nodo=nodo, dispositivo=dev, rxchannel=rx, editable=editable,
                motivo_editar=motivo_vivo, activo=activo,
                valores={k: dict(v, normal=_normal(k, v["valor"])) for k, v in vals.items()},
                duplex=extra.get("duplex", ""),
                opciones={k: sorted(m, key=m.get) for k, (_l, m) in ORIGEN.items()},
                max_cuadros=MAX_CUADROS)


def _respaldar():
    d = os.path.dirname(SUSB_CONF)
    dest = "{}.aslscan-{}".format(SUSB_CONF, dt.datetime.now().strftime("%Y%m%d_%H%M%S"))
    shutil.copy2(SUSB_CONF, dest)
    viejos = sorted(f for f in os.listdir(d) if f.startswith(os.path.basename(SUSB_CONF) + ".aslscan-"))
    for f in viejos[:-GUARDAR]:
        try:
            os.remove(os.path.join(d, f))
        except OSError:
            pass
    return dest


def _validar(cambios):
    """{clave: valor de la página} → [(clave, comando CLI, valor esperado en el archivo)]."""
    out = []
    for k, v in (cambios or {}).items():
        if k in NIVELES:
            n = _entero(v, -1)
            if not 0 <= n <= 999:
                raise ValueError("{} va de 0 a 999".format(k))
            out.append((k, "susb tune {} {}".format(NIVELES[k], n), str(n)))
        elif k in SINO:
            si = v is True or _sino(v)
            out.append((k, "susb tune menu-support {}{}".format(SINO[k], 1 if si else 0), "yes" if si else "no"))
        elif k in ORIGEN:
            letra, mapa = ORIGEN[k]
            v = str(v or "").strip().lower()
            if v not in mapa:
                raise ValueError("{} solo puede ser {}".format(k, ", ".join(sorted(mapa, key=mapa.get))))
            out.append((k, "susb tune menu-support {}{}".format(letra, mapa[v]), v))
        elif k in RETARDOS:
            n = _entero(v, -1)
            if not 0 <= n <= MAX_CUADROS:
                raise ValueError("{} va de 0 a {} cuadros de 20 ms".format(k, MAX_CUADROS))
            out.append((k, "susb tune menu-support {}{}".format(RETARDOS[k], n), str(n)))
        else:
            raise ValueError("No se puede cambiar {} desde aquí".format(k))
    return out


def _cli(cmd):
    rc, out = backends._rx(cmd, timeout=8)
    if rc != 0 or re.search(r"no such command|invalid command|usage:|not found|unable", out, re.I):
        raise RuntimeError("«{}» → {}".format(cmd, out[:200] or "error {}".format(rc)))
    return out


def _mandar(dev, pasos):
    _cli("susb active " + dev)
    for _k, cmd, _e in pasos:
        _cli(cmd)
    _cli("susb tune save")


def _iguales(k, a, b):
    if k in SINO:
        return _sino(a) == _sino(b)
    if k in NIVELES or k in RETARDOS:
        return _entero(a, -1) == _entero(b, -2)
    return str(a or "").strip().lower() == str(b or "").strip().lower()


def guardar(cfg, cambios, usuario=""):
    st = estado(cfg)
    if not st.get("disponible"):
        raise ValueError(st.get("motivo") or "No disponible")
    if not st.get("editable"):
        raise ValueError(st.get("motivo_editar") or "No se puede cambiar en este nodo")
    dev = st["dispositivo"]
    antes = {k: st["valores"][k]["valor"] for k in DEFECTO}
    pasos = [p for p in _validar(cambios) if not _iguales(p[0], antes[p[0]], p[2])]
    if not pasos:
        return dict(st, cambiados=[])
    with _lock:
        copia = _respaldar()
        try:
            _mandar(dev, pasos)
            ahora = _valores(_leer(), dev)
            mal = [k for k, _c, esp in pasos if not _iguales(k, ahora[k]["valor"], esp)]
            if mal:
                raise RuntimeError("Después de guardar, {} no quedó como se pidió".format(", ".join(mal)))
        except Exception as e:
            log.warning("Radio: falló el cambio (%s); regreso los valores anteriores", e)
            try:
                _mandar(dev, _validar({k: antes[k] for k, _c, _e in pasos
                                       if k not in ORIGEN or antes[k].lower() in ORIGEN[k][1]}))
            except Exception as e2:
                log.error("Radio: no pude regresar los valores anteriores: %s (copia: %s)", e2, copia)
                raise RuntimeError("{}. Tampoco pude regresar los valores anteriores; la copia del archivo está en {}"
                                   .format(e, copia))
            raise RuntimeError("{}. Regresé los valores anteriores.".format(e))
    log.info("Radio (%s): %s cambió %s (copia anterior: %s)", dev, usuario or "?",
             ", ".join("{}={}".format(k, e) for k, _c, e in pasos), os.path.basename(copia))
    return dict(estado(cfg), cambiados=[k for k, _c, _e in pasos], antes={k: _normal(k, antes[k]) for k, _c, _e in pasos})


def cargado(cfg):
    """Lo que tiene cargado el driver (texto de «susb show settings»), para comparar."""
    st = estado(cfg)
    if not st.get("disponible"):
        raise ValueError(st.get("motivo") or "No disponible")
    try:
        _cli("susb active " + st["dispositivo"])
        rc, out = backends._rx("susb show settings", timeout=8)
    except Exception as e:
        raise RuntimeError("No pude preguntarle a Asterisk: {}".format(e))
    return out
