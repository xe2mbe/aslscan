"""
Usuarios que se conectan al nodo desde el celular o la computadora (IAX2):
QSO One, DVSwitch Mobile, iaxRpt, Zoiper…  (AllStarLink / HamVOIP)

Este archivo es el mismo en HAMNA y en ASLSCAN.

Hay dos tipos de usuario, cada uno con su contexto en extensions.conf:
  · radio     contexto iaxrpt      — la aplicación trae su botón de PTT (QSO One en
                                     «IAX Direct», DVSwitch Mobile en «IAXRpt», iaxRpt)
  · telefono  contexto iax-client  — aplicaciones de teléfono (Zoiper, DVSwitch Mobile en
                                     modo teléfono); entran como INDICATIVO-P

Dónde se guardan:
  · ASL3 trae plantillas en iax.conf ([iaxrpt](!) e [iaxclient](!)) y un archivo
    de usuarios para cada una (custom/iax/iaxrpt-users.conf e iaxclient-users.conf).
  · Si el nodo no tiene la plantilla con su archivo (HamVOIP, ASL2), el usuario
    va completo al final de iax.conf.

Solo se toca la sección del usuario: lo demás (comentarios, otros usuarios) queda
igual. Antes de cada cambio se guarda una copia en <datos>/iax (las últimas 10 de
cada archivo). Se aplica con `iax2 reload`, que no reinicia Asterisk ni corta a
nadie, y se revisa con `iax2 show users`; si no quedó, se regresa como estaba.
"""
import datetime as dt
import logging
import os
import random
import re
import stat
import subprocess
import threading
import time

from . import backends, paths

log = logging.getLogger(__name__)

ETC = "/etc/asterisk"
GUARDAR = 10
TIPOS = {
    "radio": {"plantilla": "iaxrpt", "contexto": "iaxrpt", "archivo": "iaxrpt-users.conf", "type": "user"},
    "telefono": {"plantilla": "iaxclient", "contexto": "iax-client", "archivo": "iaxclient-users.conf", "type": "friend"},
}
RESERVADOS = {"general", "radio", "radio-secure", "iaxrpt", "iaxclient", "iax-client", "allstar-sys",
              "allstar-public", "authoritative", "callnumberlimits", "guest", "default"}
# `iax2 show users` recorta los nombres a 15 letras: así siempre se puede comprobar que quedó
USUARIO_RX = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{2,14}\Z")
INDICATIVO_RX = re.compile(r"^[A-Z0-9][A-Z0-9/-]{2,7}\Z")       # app_rpt: hasta 8 letras
CLAVE_RX = re.compile(r"^[A-Za-z0-9._@%+!-]{10,40}\Z")
HOST_RX = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\Z")
LETRAS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"    # sin 0/O ni 1/l/i/I
HDR_RX = re.compile(r"^\s*\[([^\]]+)\]\s*(?:\(([^)]*)\))?")
KEY_RX = re.compile(r"^\s*([A-Za-z0-9_]+)\s*=>?\s*(.*?)\s*$")
INC_RX = re.compile(r"^\s*#(?:try)?include\s+[\"<]?([^\">\s;]+)")
# Lo que ya da la plantilla (o se vuelve a escribir) al pasar un usuario al otro tipo
PROPIAS = {"type", "context", "auth", "host", "user", "secret", "callerid", "disallow", "allow", "transfer"}

_lock = threading.Lock()
_azar = random.SystemRandom()        # el módulo secrets es de Python 3.6


# ── Leer ─────────────────────────────────────────────────────────────────────
def _ruta(*partes):
    return os.path.join(ETC, *partes)


def _iax_conf():
    return _ruta("iax.conf")


def _leer(ruta):
    # surrogateescape: lo que no sea UTF-8 se vuelve a escribir tal cual
    with open(ruta, encoding="utf-8", errors="surrogateescape", newline="") as f:
        return f.read()


def _cortar(linea):
    """(contenido, comentario): «;» empieza un comentario, «\\;» no."""
    i = -1
    while True:
        i = linea.find(";", i + 1)
        if i < 0:
            return linea, ""
        if i == 0 or linea[i - 1] != "\\":
            return linea[:i], linea[i:]


def _utiles(lineas):
    """[contenido sin comentarios] por renglón (también quita los bloques ;-- … --;)."""
    out, bloque = [], False
    for ln in lineas:
        s = ln.strip()
        if bloque:
            bloque = "--;" not in s
            out.append("")
            continue
        if s.startswith(";--") and not s.startswith(";---"):
            bloque = "--;" not in s[3:]
            out.append("")
            continue
        out.append(_cortar(ln)[0].strip())
    return out


def _secciones(texto):
    """[{nombre, opciones, ini, fin, claves}] en orden. fin = renglón siguiente al último
    con datos: los comentarios de después son de lo que sigue."""
    utiles, out, cur = _utiles(texto.splitlines()), [], None
    for i, s in enumerate(utiles):
        if not s:
            continue
        if s.startswith("#"):
            cur = None                  # un #include cierra la sección para nosotros
            continue
        m = HDR_RX.match(s)
        if m:
            cur = {"nombre": m.group(1).strip(), "ini": i, "fin": i + 1, "claves": {},
                   "opciones": [x.strip() for x in (m.group(2) or "").split(",") if x.strip()]}
            out.append(cur)
            continue
        m = KEY_RX.match(s)
        if m and cur is not None:
            cur["claves"][m.group(1).lower()] = m.group(2).replace("\\;", ";")
            cur["fin"] = i + 1
    return out


def _tipo_de(sec):
    for t, d in TIPOS.items():
        if d["plantilla"] in sec["opciones"]:
            return t
        if sec["claves"].get("context") == d["contexto"]:
            return t
    return ""


def _callerid(valor):
    """«"XE2MBE" <0>» → XE2MBE"""
    v = re.sub(r"<[^>]*>\s*$", "", valor or "").strip()
    return v.strip('"').strip()


def _destino(tipo, principal):
    """Dónde va un usuario nuevo: (archivo, plantilla o "")."""
    d = TIPOS[tipo]
    plantilla = any(s["nombre"] == d["plantilla"] and "!" in s["opciones"] for s in _secciones(principal))
    incluido = any(m and os.path.basename(m.group(1)) == d["archivo"]
                   for m in (INC_RX.match(x) for x in _utiles(principal.splitlines())))
    if plantilla and incluido:
        return _ruta("custom", "iax", d["archivo"]), d["plantilla"]
    return _iax_conf(), d["plantilla"] if plantilla else ""


def _archivos():
    """Archivos donde puede haber usuarios (los que existen)."""
    todos = [_iax_conf()] + [_ruta("custom", "iax", d["archivo"]) for d in TIPOS.values()] + [_ruta("custom", "iax.conf")]
    return [p for p in todos if os.path.isfile(p)]


def _todo():
    """({archivo: texto}, [sección + archivo])"""
    textos = {p: _leer(p) for p in _archivos()}
    secs = []
    for p, t in textos.items():
        for s in _secciones(t):
            secs.append(dict(s, archivo=p))
    return textos, secs


def _usuarios(secs):
    veces = {}
    for s in secs:
        if "!" not in s["opciones"]:
            veces[s["nombre"]] = veces.get(s["nombre"], 0) + 1
    out = []
    for s in secs:
        tipo = _tipo_de(s)
        if not tipo or "!" in s["opciones"] or "+" in s["opciones"] or "inkeys" in s["claves"]:
            continue
        motivo = ""
        if s["nombre"].lower() in RESERVADOS:
            motivo = "compartida"
        elif veces[s["nombre"]] > 1:
            motivo = "repetido"
        out.append({"usuario": s["nombre"], "tipo": tipo, "indicativo": _callerid(s["claves"].get("callerid")),
                    "con_clave": bool(s["claves"].get("secret")), "archivo": s["archivo"], "fijo": motivo})
    return sorted(out, key=lambda u: (u["usuario"].lower(), u["usuario"]))


def _es_asl(cfg):
    k = cfg.get("backend") or "auto"
    return (backends.detect() if k == "auto" else k) == "asl"


def _rx(cmd, timeout=10):
    """Salida de Asterisk, o None si no contesta."""
    try:
        r = subprocess.run([backends.asterisk_bin(), "-rx", cmd], stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return None
    out = r.stdout.decode(errors="ignore")
    if r.returncode != 0 or "Unable to connect" in out:
        return None
    return out


def _cargados():
    """Nombres que Asterisk tiene cargados (recortados a 15 letras), o None si no contesta.
    Ojo: esa salida también trae las contraseñas; nunca va a la bitácora."""
    out = _rx("iax2 show users")
    if out is None or "Username" not in out:
        return None
    return {ln.split()[0] for ln in out.splitlines() if ln.strip() and not ln.startswith("Username")}


def _puerto(secs):
    for s in secs:
        if s["nombre"] == "general":
            for k in ("bindport", "port"):
                v = s["claves"].get(k, "")
                if v.isdigit() and 0 < int(v) < 65536:
                    return int(v)
    return 4569


def _avisos(cfg, nodo, secs):
    """Lo que impediría que los usuarios entren."""
    out = []
    for tipo, d in TIPOS.items():
        sal = _rx("dialplan show {}@{}".format(nodo, d["contexto"])) if re.match(r"^\d+$", nodo) else None
        if sal is not None and not re.search(r"\brpt\(", sal, re.I):
            out.append({"tipo": tipo, "contexto": d["contexto"]})
    return out


def estado(cfg):
    """Lo que muestra la página (sin contraseñas)."""
    if not _es_asl(cfg):
        return {"disponible": False, "motivo": "Solo en nodos AllStarLink / HamVOIP"}
    try:
        textos, secs = _todo()
        principal = textos[_iax_conf()]
    except (OSError, KeyError) as e:
        return {"disponible": False, "motivo": "No pude leer {}: {}".format(_iax_conf(), e)}
    usuarios = _usuarios(secs)
    cargados = _cargados()
    for u in usuarios:
        u["cargado"] = None if cargados is None else u["usuario"][:15] in cargados
    nodo = str(cfg.get("node") or backends.detect_asl_node() or "")
    puerto = _puerto(secs)
    return {"disponible": True, "usuarios": usuarios, "nodo": nodo, "puerto_local": puerto,
            "host": cfg.get("moviles_host") or "", "puerto": int(cfg.get("moviles_puerto") or 0) or puerto,
            "puerto_fijo": bool(cfg.get("moviles_puerto")),
            "asterisk": cargados is not None, "avisos": _avisos(cfg, nodo, secs),
            "destinos": {t: _destino(t, principal)[0] for t in TIPOS}, "sugerida": nueva_clave()}


def nueva_clave(largo=14):
    while True:
        c = "".join(_azar.choice(LETRAS) for _ in range(largo))
        if any(x.isdigit() for x in c) and any(x.isupper() for x in c) and any(x.islower() for x in c):
            return c


def _buscar(secs, usuario):
    u = next((x for x in _usuarios(secs) if x["usuario"] == usuario), None)
    if not u:
        raise ValueError("No existe el usuario «{}» (¿alguien cambió el archivo?)".format(usuario))
    if u["fijo"] == "compartida":
        raise ValueError("«{}» es una cuenta del sistema: cámbiala en iax.conf".format(usuario))
    if u["fijo"]:
        raise ValueError("«{}» está repetido en los archivos de IAX: corrígelo a mano".format(usuario))
    return u, next(s for s in secs if s["nombre"] == usuario and s["archivo"] == u["archivo"] and "!" not in s["opciones"])


def datos(cfg, usuario):
    """Usuario con su contraseña, para mandarle sus datos (solo administrador)."""
    if not _es_asl(cfg):
        raise ValueError("Solo en nodos AllStarLink / HamVOIP")
    _t, secs = _todo()
    u, s = _buscar(secs, str(usuario or ""))
    return dict(u, clave=s["claves"].get("secret", ""))


# ── Escribir ─────────────────────────────────────────────────────────────────
def _respaldar(ruta, texto):
    d = str(paths.data_dir() / "iax")
    os.makedirs(d, exist_ok=True)
    os.chmod(d, 0o700)                  # llevan contraseñas
    base = os.path.relpath(ruta, ETC).replace(os.sep, "_").replace("/", "_")
    dest = os.path.join(d, "{}.{}".format(base, dt.datetime.now().strftime("%Y%m%d_%H%M%S_%f")))
    fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", errors="surrogateescape", newline="") as f:
        f.write(texto)
    for viejo in sorted(f for f in os.listdir(d) if f.startswith(base + "."))[:-GUARDAR]:
        paths.rm(os.path.join(d, viejo))


def _puede(ruta):
    if os.path.exists(ruta):
        return os.access(ruta, os.W_OK)
    d = os.path.dirname(ruta)
    return os.access(d if os.path.isdir(d) else os.path.dirname(d), os.W_OK)


def _poner(ruta, texto):
    """Escribe el archivo conservando dueño y permisos. En ASL3 la carpeta custom/iax es de
    root y no deja crear archivos: ahí se escribe directo sobre el que ya está."""
    ruta = os.path.realpath(ruta)
    existe, d = os.path.exists(ruta), os.path.dirname(ruta)
    os.makedirs(d, exist_ok=True)
    if not existe or not os.access(d, os.W_OK):
        if existe:
            f = open(ruta, "r+", encoding="utf-8", errors="surrogateescape", newline="")
        else:
            f = os.fdopen(os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640), "w",
                          encoding="utf-8", errors="surrogateescape", newline="")
        with f:
            f.write(texto)
            f.truncate()
            f.flush()
            os.fsync(f.fileno())
        return
    st = os.stat(ruta)
    tmp = ruta + ".tmp-usuarios"
    paths.rm(tmp)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", errors="surrogateescape", newline="") as f:
            f.write(texto)
            f.flush()
            os.fsync(f.fileno())
        if hasattr(os, "chown") and (os.stat(tmp).st_uid, os.stat(tmp).st_gid) != (st.st_uid, st.st_gid):
            os.chown(tmp, st.st_uid, st.st_gid)
        os.chmod(tmp, stat.S_IMODE(st.st_mode))
        os.replace(tmp, ruta)
    except Exception:
        paths.rm(tmp)
        raise


def _recargar():
    try:
        os.utime(_iax_conf(), None)     # si no, Asterisk puede creer que nada cambió (archivos incluidos)
    except OSError:
        pass
    return _rx("iax2 reload", timeout=20) is not None


def _revisar(estan, no_estan):
    """¿Asterisk cargó el cambio? True/False, o None si no contesta."""
    for _ in range(8):
        c = _cargados()
        if c is None:
            return None
        if all(x[:15] in c for x in estan) and not any(x[:15] in c for x in no_estan):
            return True
        time.sleep(0.5)
    return False


def _guardar_textos(antes, nuevos, estan=(), no_estan=()):
    """Escribe los archivos que cambiaron, recarga y comprueba; si algo falla, los regresa.
    Devuelve True si Asterisk ya lo tiene, False si lo tomará al arrancar."""
    cambian = [p for p in nuevos if nuevos[p] != antes.get(p)]
    for p in cambian:
        if not _puede(p):
            raise ValueError("No tengo permiso para escribir {}".format(p))
    for p in cambian:
        if p in antes:
            _respaldar(p, antes[p])
    escritos = []

    def regresar():
        for p in escritos:
            try:
                # Uno que no existía se deja vacío: puede estar en un #include
                _poner(p, antes.get(p, ""))
            except OSError:
                log.exception("No pude regresar %s (hay copia en %s)", p, paths.data_dir() / "iax")

    try:
        for p in cambian:
            escritos.append(p)
            _poner(p, nuevos[p])
    except OSError as e:
        regresar()
        raise ValueError("No pude escribir {}: {}".format(escritos[-1], e.strerror or e))
    if not _recargar():
        return False
    ok = _revisar(estan, no_estan)
    if ok is False:
        regresar()
        _recargar()
        raise ValueError("Asterisk no cargó el cambio: se regresó la configuración anterior")
    return bool(ok)


def _eol(texto):
    return "\r\n" if "\r\n" in texto else "\n"


def _unir(lineas, eol):
    return eol.join(lineas) + eol if lineas else ""


def _estrofa(tipo, plantilla, usuario, indicativo, clave, extras=()):
    d = TIPOS[tipo]
    if plantilla:
        out = ["[{}]({})".format(usuario, plantilla)]
    else:
        out = ["[{}]".format(usuario), "type = " + d["type"], "context = " + d["contexto"], "auth = md5",
               "host = dynamic", "disallow = all", "allow = ulaw", "allow = adpcm", "allow = gsm", "transfer = no"]
        if tipo == "radio":
            out.append("requirecalltoken = no")
            extras = [x for x in extras if not x.lower().startswith("requirecalltoken")]
    out += ["secret = " + clave, _linea_callerid(tipo, indicativo)]
    return out + list(extras)


def _linea_callerid(tipo, indicativo):
    # En iaxrpt el número DEBE ser <0> (lo dice el archivo de ASL3)
    return 'callerid = "{}"{}'.format(indicativo, " <0>" if tipo == "radio" else "")


def _agregar(texto, estrofa):
    eol = _eol(texto)
    lineas = texto.splitlines()
    while lineas and not lineas[-1].strip():
        lineas.pop()
    return _unir(lineas + ([""] if lineas else []) + estrofa, eol)


def _quitar(texto, sec):
    lineas = texto.splitlines()
    ini, fin = sec["ini"], sec["fin"]
    while fin < len(lineas) and not lineas[fin].strip():
        fin += 1
    del lineas[ini:fin]
    return _unir(lineas, _eol(texto))


def _cambiar(texto, sec, valores):
    """Cambia o agrega claves dentro de la sección: {clave: renglón completo}."""
    lineas, utiles = texto.splitlines(), _utiles(texto.splitlines())
    faltan = dict(valores)
    for i in range(sec["fin"] - 1, sec["ini"], -1):
        m = KEY_RX.match(utiles[i])
        k = m.group(1).lower() if m else ""
        if k not in valores:
            continue
        if k in faltan:                 # el último es el que cuenta para Asterisk
            com = _cortar(lineas[i])[1].strip()
            lineas[i] = faltan.pop(k) + ("    " + com if com else "")
        else:
            del lineas[i]
    for ln in faltan.values():
        lineas.insert(sec["ini"] + 1, ln)
    return _unir(lineas, _eol(texto))


def _validar(b, antes):
    tipo = str(b.get("tipo") or (antes or {}).get("tipo") or "radio")
    if tipo not in TIPOS:
        raise ValueError("Tipo de acceso inválido")
    ind = str(b.get("indicativo") or "").strip()
    # Lo que ya estaba en el archivo se respeta mientras no se cambie
    if not antes or ind != antes["indicativo"] or (tipo == "radio" and tipo != antes["tipo"]):
        ind = ind.upper()
        if not INDICATIVO_RX.match(ind):
            raise ValueError("El indicativo lleva de 3 a 8 letras o números (puede llevar - o /)")
        if not re.search(r"[A-Z]", ind):
            raise ValueError("El indicativo no puede ser solo números: se confundiría con un nodo")
    clave = str(b.get("clave") or "")
    if clave and not CLAVE_RX.match(clave):
        raise ValueError("La contraseña lleva de 10 a 40 letras, números o . _ @ % + ! - (sin espacios)")
    return tipo, ind, clave


def guardar(cfg, b, por=""):
    """Alta (sin «antes») o cambio de un usuario. Devuelve (usuario, aplicado)."""
    if not _es_asl(cfg):
        raise ValueError("Solo en nodos AllStarLink / HamVOIP")
    antes_n = str(b.get("antes") or "")
    with _lock:
        textos, secs = _todo()
        if _iax_conf() not in textos:
            raise ValueError("No encontré {}".format(_iax_conf()))
        viejo, sec = _buscar(secs, antes_n) if antes_n else (None, None)
        tipo, ind, clave = _validar(b, viejo)
        nuevos = dict(textos)
        if not viejo:
            usuario = str(b.get("usuario") or "").strip() or ind
            if not USUARIO_RX.match(usuario):
                raise ValueError("El usuario lleva de 3 a 15 letras, números, guion o guion bajo (sin espacios)")
            if usuario.isdigit():
                raise ValueError("El usuario no puede ser solo números: se confundiría con un nodo")
            if usuario.lower() in RESERVADOS:
                raise ValueError("«{}» está reservado en iax.conf: usa otro nombre".format(usuario))
            igual = next((s["nombre"] for s in secs if s["nombre"].lower() == usuario.lower()), None)
            if igual:
                raise ValueError("Ya existe «{}»: edítalo, o usa otro nombre (por ejemplo {}-2)".format(igual, usuario[:13]))
            if not clave:
                raise ValueError("Falta la contraseña")
            ruta, plantilla = _destino(tipo, textos[_iax_conf()])
            nuevos[ruta] = _agregar(nuevos.get(ruta, ""), _estrofa(tipo, plantilla, usuario, ind, clave))
        else:
            usuario, ruta = antes_n, viejo["archivo"]
            final = clave or sec["claves"].get("secret", "")
            if not final:
                raise ValueError("Falta la contraseña")
            if tipo != viejo["tipo"]:
                lineas, utiles = textos[ruta].splitlines(), _utiles(textos[ruta].splitlines())
                extras = [lineas[i].strip() for i in range(sec["ini"] + 1, sec["fin"])
                          if KEY_RX.match(utiles[i]) and KEY_RX.match(utiles[i]).group(1).lower() not in PROPIAS]
                nuevos[ruta] = _quitar(nuevos[ruta], sec)
                destino, plantilla = _destino(tipo, textos[_iax_conf()])
                nuevos[destino] = _agregar(nuevos.get(destino, ""), _estrofa(
                    tipo, plantilla, usuario, ind, final.replace(";", "\\;"), extras))
            else:
                cambios = {}
                if clave and clave != sec["claves"].get("secret"):
                    cambios["secret"] = "secret = " + clave
                if ind != viejo["indicativo"]:
                    cambios["callerid"] = _linea_callerid(tipo, ind)
                if cambios:
                    nuevos[ruta] = _cambiar(nuevos[ruta], sec, cambios)
            clave = final
        # Antes de escribir, lo nuevo se vuelve a leer: este usuario como se pidió y los demás iguales
        _comprobar(textos, nuevos, usuario, tipo, ind, clave)
        aplicado = True
        if nuevos != textos:
            aplicado = _guardar_textos(textos, nuevos, estan=[usuario])
    log.info("%s %s el acceso IAX «%s» (%s, %s)", por, "cambió" if viejo else "creó", usuario, tipo, ind)
    return usuario, aplicado


def _comprobar(antes, nuevos, usuario, tipo=None, ind="", clave=""):
    def mapa(textos):
        return [(p, s["nombre"], s["opciones"], s["claves"]) for p in sorted(textos)
                for s in _secciones(textos[p]) if s["nombre"] != usuario]
    bien = mapa(antes) == mapa(nuevos)
    mios = [s for p in nuevos for s in _secciones(nuevos[p]) if s["nombre"] == usuario]
    if tipo is None:
        bien = bien and not mios
    else:
        bien = (bien and len(mios) == 1 and _tipo_de(mios[0]) == tipo and mios[0]["claves"].get("secret") == clave and
                _callerid(mios[0]["claves"].get("callerid")) == ind)
    if not bien:
        raise ValueError("No pude hacer el cambio sin tocar lo demás del archivo: no se escribió nada")


def borrar(cfg, usuario, por=""):
    """Quita un usuario. Si está conectado en ese momento, sigue hasta que se desconecte."""
    if not _es_asl(cfg):
        raise ValueError("Solo en nodos AllStarLink / HamVOIP")
    usuario = str(usuario or "")
    with _lock:
        textos, secs = _todo()
        u, sec = _buscar(secs, usuario)
        nuevos = dict(textos)
        nuevos[u["archivo"]] = _quitar(textos[u["archivo"]], sec)
        _comprobar(textos, nuevos, usuario)
        aplicado = _guardar_textos(textos, nuevos, no_estan=[usuario])
    log.info("%s borró el acceso IAX «%s»", por, usuario)
    return aplicado


def conexion(host, puerto):
    """Valida la dirección y el puerto que los usuarios ponen en su aplicación."""
    host = str(host or "").strip()
    if host and not HOST_RX.match(host):
        raise ValueError("Escribe solo la dirección, sin https:// ni puerto (por ejemplo nodo.ejemplo.net)")
    puerto = str(puerto or "").strip()
    if puerto and not (puerto.isdigit() and 0 < int(puerto) < 65536):
        raise ValueError("El puerto va de 1 a 65535")
    return {"moviles_host": host, "moviles_puerto": int(puerto) if puerto else 0}
