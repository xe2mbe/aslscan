"""
ASLSCAN — comandos de Asterisk por el AMI, con una sola conexión abierta.

Cada «asterisk -rx» abre una conexión nueva a la consola de Asterisk. En HamVOIP
(Asterisk 1.4) cada una de esas conexiones deja unos 800 bytes que Asterisk no
libera, y tarda ~0.5 s en una Raspberry: con el historial de conexiones
revisando los nodos cada pocos segundos, Asterisk llegó a 1.1 GB en una semana
(issue #4 de ASLSCAN; #24 de HAMNA). Por el AMI, con la conexión abierta, la misma consulta no deja
nada y tarda ~0.5 ms.

    command("rpt xnode 1999")  →  el mismo texto que daría asterisk -rx,
                                   o None si el AMI no se puede usar

La cuenta sale de /etc/asterisk/manager.conf: la primera con «secret» que
pueda mandar comandos (write = …command… o all) y no niegue 127.0.0.1. Si no
hay AMI (apagado, sin permiso para leer manager.conf, otra máquina), None, y
quien llama usa asterisk -rx como siempre. Funciona con la respuesta de
Asterisk 1.4 («Response: Follows … --END COMMAND--») y con la de Asterisk 13 en
adelante (líneas «Output: …»).
"""
import logging
import re
import socket
import threading
import time

log = logging.getLogger("aslscan.ami")

MANAGER_CONF = "/etc/asterisk/manager.conf"
HOST = "127.0.0.1"
ESPERA_FALLA = 60          # s sin volver a intentar el AMI después de una falla
TIMEOUT_CONECTAR = 3

_lock = threading.Lock()
_estado = {"sock": None, "f": None, "falla_t": 0.0, "n": 0, "aviso": False}


# ── La cuenta ────────────────────────────────────────────────────────────────
def _secciones(txt):
    out, actual = {}, None
    for linea in txt.splitlines():
        linea = linea.split(";", 1)[0].strip()
        if not linea:
            continue
        m = re.match(r"^\[([^\]]+)\]", linea)
        if m:
            actual = m.group(1).strip()
            out.setdefault(actual, [])
            continue
        if actual is not None and "=" in linea:
            k, v = linea.split("=", 1)
            k = k.strip().lstrip(">").strip().lower()
            out[actual].append((k, v.strip().lstrip(">").strip()))
    return out


def _niega_local(pares):
    """¿deny/permit dejan fuera a 127.0.0.1? (deny 0.0.0.0/0.0.0.0 + permit 127.0.0.1 es lo normal)."""
    deny = [v for k, v in pares if k == "deny"]
    permit = [v for k, v in pares if k == "permit"]
    if not deny:
        return False
    return not any(v.startswith("127.") or v.startswith("0.0.0.0") for v in permit)


def cuenta(path=MANAGER_CONF):
    """(puerto, usuario, clave) o None."""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            secs = _secciones(f.read())
    except OSError:
        return None
    gen = dict(secs.get("general", []))
    if gen.get("enabled", "no").lower() not in ("yes", "true", "1", "on"):
        return None
    try:
        puerto = int(gen.get("port") or 5038)
    except ValueError:
        puerto = 5038
    bind = gen.get("bindaddr", "0.0.0.0")
    if bind not in ("0.0.0.0", "127.0.0.1", "::", ""):
        return None                      # escucha sólo en otra dirección: no se usa
    for nombre, pares in secs.items():
        if nombre == "general":
            continue
        d = dict(pares)
        permisos = {p.strip().lower() for p in (d.get("write") or "").split(",")}
        if d.get("secret") and ("command" in permisos or "all" in permisos) and not _niega_local(pares):
            return puerto, nombre, d["secret"]
    return None


# ── La conexión ──────────────────────────────────────────────────────────────
def _cerrar():
    for k in ("f", "sock"):
        try:
            if _estado[k]:
                _estado[k].close()
        except OSError:
            pass
        _estado[k] = None


def _mandar(campos):
    _estado["n"] += 1
    aid = "aslscan-{}".format(_estado["n"])
    txt = "".join("{}: {}\r\n".format(k, v) for k, v in campos) + "ActionID: {}\r\n\r\n".format(aid)
    _estado["f"].write(txt.encode("utf-8"))
    _estado["f"].flush()
    return aid


def _linea():
    b = _estado["f"].readline()
    if not b:
        raise OSError("el AMI cerró la conexión")
    return b.decode("utf-8", errors="ignore")


def _respuesta(aid):
    """(encabezados, salida) del paquete con ese ActionID; los eventos y paquetes ajenos se saltan."""
    while True:
        enc, salida, sigue = {}, [], False
        primera = True
        while True:
            l = _linea()
            if primera and l.startswith("Response: Follows"):
                sigue = True                    # Asterisk 1.4: la salida va en crudo hasta --END COMMAND--
            primera = False
            if sigue:
                if l.rstrip("\r\n").endswith("--END COMMAND--"):
                    fin = l.rstrip("\r\n")[:-len("--END COMMAND--")]
                    if fin:
                        salida.append(fin)
                    _linea()                    # la línea vacía que cierra el paquete
                    break
                m = re.match(r"^(Response|Privilege|ActionID): ?(.*?)\r?\n$", l) if not salida else None
                if m:
                    enc[m.group(1)] = m.group(2)
                else:
                    salida.append(l.rstrip("\r\n"))
                continue
            if l in ("\r\n", "\n"):
                break
            k, _s, v = l.rstrip("\r\n").partition(": ")
            if k == "Output":
                salida.append(v)                # Asterisk 13 y después
            else:
                enc[k] = v
        if enc.get("ActionID") == aid:
            return enc, "\n".join(salida)


def _conectar():
    c = cuenta()
    if not c:
        raise OSError("sin cuenta de AMI en manager.conf")
    puerto, usuario, clave = c
    s = socket.create_connection((HOST, puerto), timeout=TIMEOUT_CONECTAR)
    _estado["sock"], _estado["f"] = s, s.makefile("rwb")
    if not _linea().startswith("Asterisk Call Manager"):
        raise OSError("no es el AMI de Asterisk")
    aid = _mandar([("Action", "Login"), ("Username", usuario), ("Secret", clave), ("Events", "off")])
    enc, _ = _respuesta(aid)
    if enc.get("Response", "").lower() != "success":
        raise OSError("el AMI rechazó la cuenta «{}»".format(usuario))
    log.info("[AMI] conectado como «%s»: los comandos de Asterisk van por el AMI", usuario)


def command(cmd, timeout=8):
    """La salida del comando (como asterisk -rx), o None si el AMI no se puede usar ahora."""
    with _lock:
        if time.time() - _estado["falla_t"] < ESPERA_FALLA:
            return None
        for intento in (1, 2):                  # una reconexión si la conexión guardada ya no sirve
            nueva = not _estado["f"]
            try:
                if nueva:
                    _conectar()
                _estado["sock"].settimeout(timeout)
                enc, salida = _respuesta(_mandar([("Action", "Command"), ("Command", cmd)]))
                # Asterisk 13+ contesta «Response: Error / Message: Command output follows» cuando el comando
                # no existe o falla, y aun así manda la salida (como asterisk -rx): eso no es una falla del AMI.
                if (enc.get("Response", "").lower() == "error"
                        and "output follows" not in enc.get("Message", "").lower()):
                    raise OSError(enc.get("Message") or "el AMI no aceptó el comando")
                return salida.strip("\n")
            except (OSError, ValueError) as e:
                _cerrar()
                if nueva or intento == 2:
                    if not _estado["aviso"]:
                        log.info("[AMI] no se puede usar (%s): sigo con asterisk -rx", e)
                        _estado["aviso"] = True
                    _estado["falla_t"] = time.time()
                    return None
        return None


def disponible():
    """¿El último intento por el AMI funcionó? (para espaciar revisiones cuando se usa asterisk -rx)."""
    return _estado["f"] is not None
