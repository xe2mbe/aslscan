/* ASLSCAN — interfaz (Dashboard de HAMNA Web por separado) */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const S = { tab: "conexiones", status: null, cfg: null, info: null, setSec: "nodo" };
try { S.setSec = new URLSearchParams(location.search).get("set") || localStorage.getItem("aslscan.set") || "nodo"; } catch {}

/* ── API ─────────────────────────────────────────────────────────────────── */
async function api(path, { method = "GET", json, form } = {}) {
  const opt = { method, headers: { "X-ASLSCAN": "1" }, credentials: "same-origin" };
  if (json !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(json); }
  if (form) opt.body = form;
  const r = await fetch(path, opt);
  if (r.status === 401 && path !== "api/login") { showLogin(); throw new Error("Inicia sesión"); }
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  if (!r.ok || (data && data.ok === false)) throw new Error((data && data.error) || `Error ${r.status}`);
  return data;
}

function toast(msg, isErr = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast" + (isErr ? " error" : "");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), isErr ? 6000 : 2800);
}
async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(e.message, true); throw e; }
}
function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = label || "Procesando…"; }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

const fmt = (s) => {
  s = Math.max(0, Math.round(+s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
};
const fmtLeft = (s) => {
  if (s == null) return "";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${s} s`;
};

/* ── Modal ───────────────────────────────────────────────────────────────── */
function openModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  $("#modal").classList.remove("hidden");
  const f = $("#modalBody input:not([type=hidden]):not([type=checkbox]), #modalBody textarea");
  if (f) setTimeout(() => f.focus(), 30);
}
function closeModal() {
  $$("#modalBody audio").forEach((a) => a.pause());
  $("#modal").classList.add("hidden");
  $("#modalBody").innerHTML = "";
}
$("#modalClose").onclick = closeModal;
$("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
function confirmBox(msg, okLabel = "Sí, continuar", danger = true) {
  return new Promise((res) => {
    openModal("Confirmar", `<p>${esc(msg)}</p><div class="modal-actions">
      <button class="btn" id="cNo">Cancelar</button>
      <button class="btn ${danger ? "danger" : "primary"}" id="cYes">${esc(okLabel)}</button></div>`);
    $("#cNo").onclick = () => { closeModal(); res(false); };
    $("#cYes").onclick = () => { closeModal(); res(true); };
  });
}

/* ── Sesión ──────────────────────────────────────────────────────────────── */
function showLogin() {
  $("#app").classList.add("hidden"); $("#login").classList.remove("hidden");
  // el panel «Mi perfil» y las ventanas están fuera de la página: también se cierran
  $("#perfil").classList.add("hidden"); $("#pwOld").value = $("#pwNew").value = "";
  if (!$("#modal").classList.contains("hidden")) closeModal();
  S.polling = false; clearTimeout(S.pollTimer);
  clearInterval(S.clockTimer); S.clockTimer = null;
  let last = ""; try { last = localStorage.getItem("aslscan.user") || ""; } catch {}
  if (last && !$("#loginUser").value) $("#loginUser").value = last;
  setTimeout(() => ($("#loginUser").value ? $("#loginPw") : $("#loginUser")).focus(), 50);
}
$$(".lang-pick button").forEach((b) => {
  b.classList.toggle("on", b.dataset.lang === window.HAMNA_LANG);
  b.onclick = () => window.hamnaSetLang(b.dataset.lang);
});
$("#loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("#loginErr").textContent = "";
  const b = $("#loginForm button"); busy(b, true, "Entrando…");
  const usuario = $("#loginUser").value.trim();
  try {
    const r = await api("api/login", { method: "POST", json: { usuario, password: $("#loginPw").value } });
    $("#loginPw").value = ""; S.me = r.usuario;
    try { localStorage.setItem("aslscan.user", usuario); } catch {}
    start();
  }
  catch (err) { $("#loginErr").textContent = err.message; }
  finally { busy(b, false); }
};

async function start() {
  $("#login").classList.add("hidden");
  let me = null;
  try { me = await api("api/me"); S.me = me.usuario; } catch {}
  $("#app").classList.remove("hidden");
  try { S.cfg = await api("api/ajustes"); } catch { return; }
  try { S.me = (await api("api/me")).usuario; } catch {}
  if (S.me) {
    if (S.me.idioma && S.me.idioma !== window.HAMNA_LANG) { window.hamnaSetLang(S.me.idioma); return; }
    if (!S.me.idioma) api("api/mi-idioma", { method: "PUT", json: { idioma: window.HAMNA_LANG } }).catch(() => {});
  }
  applyRole();
  updateNodeLabel();
  if (isAdmin()) api("api/actualizaciones").then(markUpdate).catch(() => {});
  S.polling = true;
  await poll();
  if (!S.clockTimer) S.clockTimer = setInterval(tickClock, 1000);
  const q = new URLSearchParams(location.search).get("tab");
  let saved = ""; try { saved = localStorage.getItem("aslscan.tab") || ""; } catch {}
  const pedida = location.hash.slice(1) || q || saved || "conexiones";   // la primera vez: el Dashboard
  showTab(pedida);
}

/* ── Monitor del equipo ──────────────────────────────────────────────────────
   Los datos vienen en /api/status (sin consultas extra). */
const fmtB = (b) => b == null ? "—" : b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? Math.round(b / 1e6) + " MB" : Math.round(b / 1e3) + " kB";
const fmtRate = (b) => b == null ? "—" : b >= 125000 ? (b * 8 / 1e6).toFixed(1) + " Mb/s" : Math.round(b * 8 / 1e3) + " kb/s";
function setBar(id, pct) {
  const el = $(id); if (!el) return;
  el.style.width = (pct == null ? 0 : Math.min(100, pct)) + "%";
  el.className = pct >= 90 ? "bad" : pct >= 75 ? "warn" : "";
}
function renderSys(d, ver) {
  if (ver && $("#appVer").textContent !== "v" + ver) $("#appVer").textContent = "v" + ver;
  if (!d) { $("#sideMon").classList.add("hidden"); return; }
  $("#sideMon").classList.remove("hidden");
  const L = (es, en) => (window.HAMNA_LANG === "es" ? es : en);
  $$("#sideMon [data-l]").forEach((el) => {
    const k = el.dataset.l, en = { "Equipo": "System", "Disco": "Disk", "Temp.": "Temp.", "Carga": "Load" }[k];
    el.textContent = window.HAMNA_LANG === "es" ? k : (en || k);
  });
  // Esta zona es translate="no" (números): sus títulos se ponen aquí
  $$("#sideMon [data-t]").forEach((el) => { el.title = el.dataset.t === "rx" ? L("Bajada", "Download") : L("Subida", "Upload"); });
  setBar("#mbCpu", d.cpu); $("#mvCpu").textContent = d.cpu == null ? "—" : Math.round(d.cpu) + " %";
  const mp = d.mem && d.mem.total ? (d.mem.usada / d.mem.total) * 100 : null;
  setBar("#mbMem", mp); $("#mvMem").textContent = d.mem ? `${fmtB(d.mem.usada)} / ${fmtB(d.mem.total)}` : "—";
  const dp = d.disco && d.disco.total ? (d.disco.usada / d.disco.total) * 100 : null;
  setBar("#mbDisk", dp); $("#mvDisk").textContent = d.disco ? `${fmtB(d.disco.usada)} / ${fmtB(d.disco.total)}` : "—";
  $("#tmCpu").textContent = d.cpu == null ? "—" : Math.round(d.cpu) + " %";
  $("#tmCpu").className = d.cpu >= 90 ? "bad" : d.cpu >= 75 ? "warn" : "";
  $("#tmTemp").textContent = d.temp == null ? "—" : Math.round(d.temp) + " °C";
  $("#tmTemp").className = d.temp >= 80 ? "bad" : d.temp >= 70 ? "warn" : "";
  $(".tm-temp").classList.toggle("hidden", d.temp == null);
  const t = $("#mvTemp");
  t.textContent = d.temp == null ? "—" : d.temp.toFixed(1) + " °C";
  t.className = d.temp >= 80 ? "bad" : d.temp >= 70 ? "warn" : "";
  const ld = $("#mvLoad");
  ld.textContent = d.carga == null ? "—" : d.carga.toFixed(2);
  ld.className = d.carga >= d.nucleos ? "bad" : d.carga >= d.nucleos * 0.75 ? "warn" : "";
  $("#mvRx").textContent = fmtRate(d.rx_bps); $("#mvTx").textContent = fmtRate(d.tx_bps);
  if (d.encendido_s != null) {
    const s = d.encendido_s, dd = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60);
    $("#monUp").textContent = L("encendido ", "up ") + (dd ? `${dd} d ${hh} h` : hh ? `${hh} h ${mm} min` : `${mm} min`);
  }
  $("#sideMon").title = L("Datos del equipo del nodo · se actualizan con el estado", "Node system data · updated with the status");
}

/* ── Logo ────────────────────────────────────────────────────────────────── */
function applyLogo(url) {
  S.logo = url || "";
  for (const id of ["#brandLogo", "#loginLogo", "#topLogo"]) {
    const img = $(id);
    if (url) { if (img.getAttribute("src") !== url) img.src = url; img.classList.remove("hidden"); }
    else { img.removeAttribute("src"); img.classList.add("hidden"); }
  }
  const pv = $("#logoPreview");
  if (pv) pv.innerHTML = url ? `<img src="${esc(url)}" alt="Logo">` : '<span class="muted">Sin logo</span>';
  const del = $("#btnLogoDel");
  if (del) del.classList.toggle("hidden", !url);
}
/* Reduce la imagen en el navegador (máx. 400 px) para que el nodo no procese nada */
function shrinkImage(file, max = 400) {
  return new Promise((res, rej) => {
    if (file.type === "image/gif") return res(file);           // conservar animación
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, max / Math.max(img.width, img.height));
      if (k === 1 && file.size < 300 * 1024) return res(file);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      // WEBP conserva la transparencia; si el navegador no lo sabe hacer, devuelve PNG
      c.toBlob((b) => b ? res(b) : rej(new Error("No pude leer la imagen")), "image/webp", 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("No pude leer la imagen")); };
    img.src = url;
  });
}
$("#logoFile").onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const blob = await shrinkImage(file);
    const ext = { "image/webp": ".webp", "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif" }[blob.type] || ".png";
    const fd = new FormData(); fd.append("archivo", blob, "logo" + ext);
    const r = await upload("api/ajustes/logo", fd);
    applyLogo(r.logo); toast("Logo guardado");
  } catch (err) { toast(err.message, true); }
};
$("#btnLogoDel").onclick = async () => {
  if (!(await confirmBox("¿Quitar el logo?", "Quitar"))) return;
  const r = await run(() => api("api/ajustes/logo", { method: "DELETE" }), "Logo quitado");
  applyLogo(r.logo);
};

/* ── Pestañas ────────────────────────────────────────────────────────────── */
$$("#tabs button").forEach((b) => (b.onclick = () => { showTab(b.dataset.tab); closeDrawer(); }));

/* ── Menú de hamburguesa ──────────────────────────────────────────────────────
   Computadora: la barra lateral se esconde y se recuerda. Celular: cajón. */
const isMobile = () => matchMedia("(max-width: 960px)").matches;
function syncMenuBtn() {
  const open = isMobile() ? document.body.classList.contains("nav-open") : !document.body.classList.contains("nav-collapsed");
  $("#btnMenu").setAttribute("aria-expanded", String(open));
}
function closeDrawer() { document.body.classList.remove("nav-open"); syncMenuBtn(); }
$("#btnMenu").onclick = () => {
  if (isMobile()) document.body.classList.toggle("nav-open");
  else {
    document.body.classList.remove("nav-collapsed");
    try { localStorage.setItem("aslscan.nav", "open"); } catch {}
  }
  syncMenuBtn();
};
$("#btnHideMenu").onclick = () => {
  if (isMobile()) return closeDrawer();
  document.body.classList.add("nav-collapsed");
  try { localStorage.setItem("aslscan.nav", "collapsed"); } catch {}
  syncMenuBtn();
};
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
try { if (localStorage.getItem("aslscan.nav") === "collapsed") document.body.classList.add("nav-collapsed"); } catch {}
const TABS = ["conexiones", "prog", "nodos", "ajustes"];
const TAB_ALIAS = { dashboard: "conexiones", sesiones: "conexiones" };   // nombres anteriores o nuevos de la misma vista
window.addEventListener("hashchange", () => { const t = TAB_ALIAS[location.hash.slice(1)] || location.hash.slice(1); if (TABS.includes(t) && t !== S.tab) showTab(t); });
function showTab(t) {
  t = TAB_ALIAS[t] || t;
  if (!TABS.includes(t)) t = "conexiones";
  if (t === "ajustes" && S.me && S.me.rol !== "admin") t = "conexiones";
  if (S.tab === "conexiones" && t !== "conexiones") stopSesiones();
  if (t !== "nodos") clearTimeout(S.nodosT);
  if (t !== "prog") clearTimeout(S.anT);
  S.tab = t;
  try { localStorage.setItem("aslscan.tab", t); } catch {}
  if (location.hash.slice(1) !== t) history.replaceState(null, "", "#" + t);
  $$("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  $$(".view").forEach((v) => v.classList.toggle("hidden", v.id !== "view-" + t));
  ({ conexiones: loadSesiones, prog: loadProg, nodos: loadNodos, ajustes: loadAjustes })[t]();
  window.scrollTo(0, 0);
}

const sysChips = (list) => (list || []).map(([k, t]) => `<span class="sys-chip ${esc(k)}" translate="no" title="${window.HAMNA_LANG === "es" ? "Tipo de nodo detectado" : "Detected node type"}">${esc(t)}</span>`).join("");
function updateNodeLabel() {
  const c = S.cfg || {};
  $("#topStation").textContent = c.station_name || (c.node ? "Nodo " + c.node : "ASLSCAN");
  $("#nodeLabel").innerHTML = (c.station_name ? `<b>${esc(c.station_name)}</b>` : "") +
    `<span class="node-line">${c.node ? `<span class="sys-chip num" translate="no" title="${LG("Número de nodo", "Node number")}">#${esc(c.node)}</span>` : ""}<span id="sysChips" class="node-line"></span></span>`;
  // Etiqueta de color con el tipo de nodo detectado (ASL3 / ASL / HamVOIP / IRLP; puede haber dos)
  getInfo().then((i) => {
    const s = i.sistemas || {}, out = [];
    if (s.asl) out.push(i.sabor === "hamvoip" ? ["hamvoip", "HamVOIP"] : ["asl", i.sabor === "asl3" ? "ASL3" : "ASL"]);
    if (s.irlp) out.push(["irlp", "IRLP"]);
    if (!out.length && c.backend && c.backend !== "auto") out.push(["", c.backend.toUpperCase()]);
    const box = $("#sysChips");
    if (box) box.innerHTML = sysChips(out);
  }).catch(() => {});
}

/* ── Estado del equipo ───────────────────────────────────────────────────────
   Para no cargar la Raspberry: cada 5 s y nada con la pestaña oculta. El reloj
   avanza solo en el navegador con la hora que mandó el nodo. */
const POLL_IDLE = 5000;
function schedulePoll() {
  clearTimeout(S.pollTimer);
  if (!S.polling || document.hidden) return;
  S.pollTimer = setTimeout(poll, POLL_IDLE);
}
document.addEventListener("visibilitychange", () => {
  if (!S.polling) return;
  if (document.hidden) { clearTimeout(S.pollTimer); stopSesiones(); }
  else { poll(); if (S.tab === "conexiones") loadSesiones(); }
});
const pad2 = (n) => String(n).padStart(2, "0");
function tickClock() {
  if (S.tzOff == null || document.hidden) return;
  const now = Date.now() + S.skew;
  const loc = new Date(now + S.tzOff), utc = new Date(now);
  $("#clockLocal").textContent = `${pad2(loc.getUTCHours())}:${pad2(loc.getUTCMinutes())}:${pad2(loc.getUTCSeconds())}`;
  $("#clockUtc").textContent = `UTC ${pad2(utc.getUTCHours())}:${pad2(utc.getUTCMinutes())}`;
  $("#clockTop").textContent = $("#clockLocal").textContent;
}
// ── Escuchar en vivo ─────────────────────────────────────────────────────────
// El nodo manda µ-law 8 kHz; aquí se decodifica y se reproduce con Web Audio.
const LIVE = { on: false, ctx: null, ctrl: null, next: 0 };
const MULAW = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const u = ~i & 0xff, exp = (u >> 4) & 7, s = (((u & 0x0f) << 3) + 0x84) << exp;
    t[i] = ((u & 0x80) ? -(s - 0x84) : (s - 0x84)) / 32768;
  }
  return t;
})();
function irlpBtn(lv) {
  if (!S.me || S.me.rol !== "admin") return "";
  return lv.irlp_activado
    ? `<div class="actions" style="margin-top:8px"><button type="button" class="btn sm ghost" data-irlplive="0">Apagar escuchar en vivo</button></div>`
    : `<div class="actions"><button type="button" class="btn sm primary" data-irlplive="1">🔊 Encender escuchar en vivo</button></div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-irlplive]");
  if (!b) return;
  const on = b.dataset.irlplive === "1";
  if (!on && !(await confirmBox("Ya no se podrá escuchar este nodo desde la página. ¿Apagar?", "Apagar"))) return;
  busy(b, true, on ? "Probando…" : "Apagando…");
  try {
    await api("api/en-vivo/irlp", { method: "POST", json: { on } });
    toast(on ? "Listo: escuchar en vivo encendido" : "Escuchar en vivo apagado");
  } catch (err) { toast(err.message); }
  busy(b, false);
  try { renderLive((await api("api/status")).envivo); } catch {}
});
function renderLive(lv) {
  if (!lv) return;
  $$(".live-btn").forEach((b) => b.classList.toggle("hidden", !lv.configurado && !LIVE.on));
  const box = $("#liveBox");
  if (!box || box.closest(".hidden")) return;
  const n = lv.oyentes.length;
  const html = lv.configurado
    ? `<div class="live-box"><h4>🔊 Audio en vivo</h4>
        <div class="muted" style="font-size:.84rem">${lv.recibiendo ? LG("Recibiendo audio del nodo", "Receiving audio from the node") : LG("Sin audio del nodo en los últimos segundos", "No audio from the node in the last few seconds")} · ${n} ${LG(n === 1 ? "persona escuchando" : "personas escuchando", n === 1 ? "person listening" : "people listening")}</div>
        ${n ? `<ul class="upd-list">${lv.oyentes.map((o) => `<li><span class="d">${esc(o.usuario)}</span><span>${esc(o.ip)} · ${fmt(o.desde)}</span></li>`).join("")}</ul>` : ""}${lv.tipo === "irlp" ? irlpBtn(lv) : ""}</div>`
    : lv.tipo === "irlp" ? `<div class="live-box"><h4>🔊 Audio en vivo</h4>
        <p class="muted" style="margin:0 0 8px">Escuchar este nodo IRLP desde la página (reflector y estaciones locales). Está apagado. Al encenderlo, ASLSCAN agrega un bloque en <code>/home/irlp/.asoundrc</code> y lo prueba; si algo falla, lo deja como estaba.</p>
        ${irlpBtn(lv)}${lv.error ? `<p class="muted">${esc(lv.error)}</p>` : ""}</div>`
    : `<div class="live-box"><h4>🔊 Audio en vivo</h4>
        <p class="muted" style="margin:0 0 6px">Para escuchar el nodo desde esta página, agrega esta línea en la sección de tu nodo en <code>/etc/asterisk/rpt.conf</code> y reinicia Asterisk cuando no haya emisión:</p>
        <pre translate="no">outstreamcmd = /opt/aslscan/bin/aslscan-live</pre>
        <p class="muted" style="margin:6px 0 0">Si HAMNA Web también está en el nodo y ya tiene su línea <code>outstreamcmd</code>, no agregues otra: con HAMNA Web 1.42 o más nuevo, el mismo audio llega a los dos.</p>${lv.error ? `<p class="muted">${esc(lv.error)}</p>` : ""}</div>`;
  if (box.innerHTML !== html) box.innerHTML = html;
}
async function liveStart() {
  LIVE.on = true;
  $$(".live-btn").forEach((b) => { b.classList.add("on", "wait"); b.title = "Detener"; });
  const Ctx = window.AudioContext || window.webkitAudioContext;
  LIVE.ctx = new Ctx();
  LIVE.next = 0;
  LIVE.ctrl = new AbortController();
  try {
    const r = await fetch("api/en-vivo", { credentials: "same-origin", signal: LIVE.ctrl.signal });
    if (!r.ok) {
      let msg = "No se pudo conectar";
      try { msg = (await r.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    const rd = r.body.getReader();
    for (;;) {
      const { value, done } = await rd.read();
      if (done || !LIVE.on) break;
      if (value && value.length) livePlay(value);
    }
    if (LIVE.on) toast("Se cortó el audio en vivo", true);
  } catch (e) {
    if (LIVE.on && e.name !== "AbortError") toast(e.message, true);
  }
  liveStop();
}
function livePlay(bytes) {
  const ctx = LIVE.ctx, buf = ctx.createBuffer(1, bytes.length, 8000), d = buf.getChannelData(0);
  for (let i = 0; i < bytes.length; i++) d[i] = MULAW[bytes[i]];
  const now = ctx.currentTime;
  if (LIVE.next < now + 0.05) LIVE.next = now + 0.4;   // se vació el colchón: 0.4 s de margen
  if (LIVE.next > now + 3) return;                     // demasiado atrasado: tirar este pedazo
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(LIVE.next);
  LIVE.next += buf.duration;
  if (LIVE.wait !== false) { $$(".live-btn").forEach((b) => b.classList.remove("wait")); LIVE.wait = false; }
}
function liveStop() {
  LIVE.on = false;
  try { LIVE.ctrl && LIVE.ctrl.abort(); } catch {}
  try { LIVE.ctx && LIVE.ctx.close(); } catch {}
  LIVE.ctx = LIVE.ctrl = null;
  LIVE.wait = true;
  $$(".live-btn").forEach((b) => { b.classList.remove("on", "wait"); b.title = "Escuchar el nodo en vivo"; });
}

async function poll() {
  clearTimeout(S.pollTimer);
  let s;
  try { s = await api("api/status"); } catch { schedulePoll(); return; }
  S.status = s;
  renderSys(s.sys, s.version);
  renderLive(s.envivo);
  renderHealthBadge(s.salud);
  renderAsterisk(s.asterisk);
  if (s.ts) {
    // Hora del nodo: s.now (hora local) y s.ts (época UTC) → desfase y zona horaria
    const [d, t] = s.now.split(" "), [Y, M, D] = d.split("-").map(Number), [h, m, x] = t.split(":").map(Number);
    S.skew = s.ts * 1000 - Date.now();
    S.tzOff = Math.round((Date.UTC(Y, M - 1, D, h, m, x) - s.ts * 1000) / 60000) * 60000;
    tickClock();
  }
  schedulePoll();
}
async function getInfo() { if (!S.info) S.info = await api("api/info"); return S.info; }
/* Subida con barra de progreso (fetch no informa el avance) */
function upload(url, fd, btn, bar) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open("POST", url); x.setRequestHeader("X-ASLSCAN", "1");
    busy(btn, true, "Subiendo…");
    if (bar) { bar.classList.remove("hidden"); x.upload.onprogress = (e) => { if (e.lengthComputable) $("div", bar).style.width = (e.loaded / e.total * 100) + "%"; }; }
    x.upload.onload = () => busy(btn, true, "Procesando…");
    x.onload = () => {
      busy(btn, false);
      let d = {}; try { d = JSON.parse(x.responseText); } catch {}
      if (x.status === 401) { showLogin(); return rej(new Error("Inicia sesión")); }
      if (x.status >= 400 || d.ok === false) rej(new Error(d.error || "Error " + x.status)); else res(d);
    };
    x.onerror = () => { busy(btn, false); rej(new Error("Se perdió la conexión con el nodo")); };
    x.send(fd);
  });
}

/* ── Ajustes ─────────────────────────────────────────────────────────────── */
$$("#setNav button").forEach((b) => (b.onclick = () => showSet(b.dataset.set)));
function showSet(k) {
  if (!$(`#setForm fieldset[data-set="${k}"]`)) k = "nodo";       // «Mi cuenta» pasó al panel «Mi perfil»
  S.setSec = k;
  try { localStorage.setItem("aslscan.set", k); } catch {}
  $$("#setNav button").forEach((b) => {
    b.classList.toggle("active", b.dataset.set === k);
    if (b.dataset.set === k && b.scrollIntoView && b.parentElement.scrollWidth > b.parentElement.clientWidth)
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  $$("#setForm fieldset").forEach((f) => f.classList.toggle("hidden", f.dataset.set !== k));
  $("#saveBar").classList.toggle("hidden", ["usuarios", "celulares", "tonos", "radio", "dtmf"].includes(k) || (k === "respaldo" && S.bkSub === "manual"));
  if (k === "sistema") loadSistema();
  if (k === "respaldo") loadRespaldo();
  if (k === "usuarios") loadUsers();
  if (k === "celulares") loadMoviles();
  if (k === "telegram") loadBotSt();
  if (k === "tonos") loadTonos();
  if (k === "nodo") loadDuplex();
  if (k === "radio") { S.radioHecho = null; loadRadio(); }
  if (k === "voz") { loadVoz(); loadPron(); }
  if (k === "clima") loadClima();
  if (k === "alertas") loadAlertasSet();
  if (k === "cxa") loadCxa();
  if (k === "dtmf") loadDtmf();
  if (k === "sistema") loadHubSt();
}
async function loadBotSt() {
  const el = $("#botSt"); if (!el) return;
  try {
    const b = await api("api/bot");
    el.textContent = b.activo ? `✅ El bot @${b.bot} está escuchando.` : b.error ? "⚠ " + b.error : "El bot no está escuchando (activa Telegram y esta casilla, y guarda).";
    el.className = "muted bot-st" + (b.activo ? " ok" : b.error ? " bad" : "");
  } catch { el.textContent = ""; }
  const bu = $("#botUsers"); if (!bu) return;
  try {
    const r = await api("api/usuarios");
    const act = r.usuarios.filter((u) => u.activo), con = act.filter((u) => u.tg)
      .sort((a, b) => (b.tg_ultimo || 0) - (a.tg_ultimo || 0));
    bu.innerHTML = `<p class="muted" style="margin:6px 0">👥 ${con.length} de ${act.length} usuarios tienen el bot vinculado</p>` +
      (con.length ? `<div class="row gap wrap">${con.map((u) => `<span class="chip" title="${esc(u.tg_nombre || "")}">${esc(u.nombre || u.usuario)} · ${
        u.tg_ultimo ? `<span>${esc(ago(u.tg_ultimo))}</span>` : "<span>sin usar</span>"}</span>`).join("")}</div>` : "") +
      (act.length > con.length ? `<p class="muted" style="margin:6px 0;font-size:.85rem">Sin vincular: ${act.filter((u) => !u.tg).map((u) => esc(u.nombre || u.usuario)).join(", ")}</p>` : "");
  } catch { bu.innerHTML = ""; }
}
async function loadAjustes() {
  S.cfg = await api("api/ajustes");
  const info = await getInfo();
  const f = $("#setForm");
  for (const el of f.elements) {
    if (!el.name || !(el.name in S.cfg)) continue;
    if (el.type === "checkbox") el.checked = !!S.cfg[el.name];
    else if (el.name !== "tg_token" && !("secret" in el.dataset)) el.value = S.cfg[el.name] ?? "";
  }
  f.tg_token.placeholder = S.cfg.tg_token_set ? "•••••• (guardado; escribe para cambiarlo)" : "123456789:ABC…";
  f.tg_token.value = "";
  f.ab_node_token.value = "";
  f.ab_node_token.placeholder = S.cfg.ab_node_token_set ? "•••••• (guardado; escribe para cambiarlo)" : "hb_…";
  f.hub_token.value = "";
  f.hub_token.placeholder = S.cfg.hub_token_set ? "•••••• (guardado; escribe para cambiarlo)" : "Vacío = el del respaldo";
  $("#detectHint").textContent = `Detectado en este equipo: ${{ asl3: "AllStarLink 3", hamvoip: "HamVOIP", asl: "AllStarLink" }[info.sabor] || info.detectado.toUpperCase()}${info.nodo_detectado ? " · nodo " + info.nodo_detectado : ""}`;
  applyLogo(S.logo);
  const celAsl = (S.cfg.backend && S.cfg.backend !== "auto" ? S.cfg.backend : info.detectado) === "asl";
  $("#setNavCel").classList.toggle("hidden", !celAsl);
  if (!celAsl && S.setSec === "celulares") S.setSec = "nodo";
  const esAsl = (S.cfg.backend && S.cfg.backend !== "auto" ? S.cfg.backend : info.detectado) === "asl";
  $("#setNavTonos").classList.toggle("hidden", !esAsl);
  $("#setNavRadio").classList.toggle("hidden", !esAsl);
  $("#setNavDtmf").classList.toggle("hidden", !esAsl);
  if (!esAsl && S.setSec === "dtmf") S.setSec = "nodo";
  if (!esAsl && S.setSec === "tonos") S.setSec = "nodo";
  if (!esAsl && S.setSec === "radio") S.setSec = "nodo";
  showSet(S.setSec);
}
$("#setForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, data = {};
  for (const el of f.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") data[el.name] = el.checked;
    else if (el.name === "tg_token" || "secret" in el.dataset) { if (el.value.trim()) data[el.name] = el.value.trim(); }
    else data[el.name] = el.value;
  }
  const r = await run(() => api("api/ajustes", { method: "PUT", json: data }), "Ajustes guardados");
  S.cfg = r.ajustes; S.info = null; updateNodeLabel(); loadAjustes();
};
$("#btnTestNode").onclick = async () => {
  const b = $("#btnTestNode"); busy(b, true, "Probando…");
  try { const r = await api("api/prueba/nodo", { method: "POST" });
    $("#testNodeMsg").textContent = (r.bien ? "✅ " : "❌ ") + r.mensaje; }
  catch (e) { $("#testNodeMsg").textContent = "❌ " + e.message; } finally { busy(b, false); }
};
$("#btnMeNombre").onclick = async () => {
  try {
    const r = await run(() => api("api/mi-nombre", { method: "PUT", json: { nombre: $("#meNombre").value } }), "Nombre guardado");
    S.me.nombre = r.nombre; refreshMe();
  } catch {}
};
/* ── Telegram en Mi perfil ─────────────────────────────────────────────── */
async function loadMiTelegram() {
  const box = $("#meTg");
  let r;
  try { r = await api("api/mi-telegram"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  clearInterval(S.tgPoll);
  if (r.vinculado) {
    box.innerHTML = `<div class="row gap wrap" style="align-items:center"><span>✅ Vinculado con <b>${esc(r.nombre || "tu Telegram")}</b>${r.bot ? ` · bot ${esc(r.bot)}` : ""}</span>
      <button type="button" class="btn sm" id="btnTgOff">Desvincular</button></div>
      <p class="muted tg-help">Escríbele al bot o toca <b>📋 Menú</b>: ahí están 🔗 Conexiones, 🩺 Salud y 🗺 Nodos.</p>`;
    $("#btnTgOff").onclick = async () => {
      if (!(await confirmBox("¿Desvincular tu Telegram? El bot ya no te reconocerá hasta que lo vuelvas a vincular.", "Desvincular"))) return;
      try { await run(() => api("api/mi-telegram", { method: "DELETE" }), "Telegram desvinculado"); loadMiTelegram(); } catch {}
    };
  } else if (!r.disponible) {
    box.innerHTML = `<p class="muted tg-help">El bot de Telegram no está activo en este nodo. ${isAdmin() ? "Actívalo en Ajustes → Telegram." : "Pídele al administrador que lo active."}</p>`;
  } else {
    box.innerHTML = `<p class="muted tg-help">Vincula tu Telegram para consultar el nodo desde el celular${S.me && ["operador", "admin"].includes(S.me.rol) ? " y conectar o desconectar nodos" : ""}.</p>
      <button type="button" class="btn sm primary" id="btnTgOn">🔗 Vincular Telegram</button>`;
    $("#btnTgOn").onclick = async () => {
      let c;
      try { c = await api("api/mi-telegram", { method: "POST" }); } catch (e) { return toast(e.message, true); }
      box.innerHTML = `<div class="tg-code"><span class="muted">Tu código</span><b translate="no">${esc(c.codigo)}</b><small class="muted">vale ${c.minutos} min</small></div>
        ${c.enlace ? `<a class="btn primary sm" href="${esc(c.enlace)}" target="_blank" rel="noopener">Abrir Telegram</a>` : ""}
        <p class="muted tg-help">Con el botón se abre el chat con ${esc(c.bot || "el bot")}: toca <b>Iniciar</b> y listo. Si no se abre, mándale al bot <code>/vincular ${esc(c.codigo)}</code>.</p>`;
      const hasta = Date.now() + c.minutos * 60000;
      S.tgPoll = setInterval(async () => {
        if ($("#perfil").classList.contains("hidden") || Date.now() > hasta) return clearInterval(S.tgPoll);
        try { const x = await api("api/mi-telegram"); if (x.vinculado) { toast("Telegram vinculado ✓"); loadMiTelegram(); } } catch {}
      }, 3000);
    };
  }
}
/* ── Mi perfil (todos los usuarios) ─────────────────────────────────────── */
function openPerfil() { $("#perfil").classList.remove("hidden"); loadMyAccount(); }
function closePerfil() { $("#perfil").classList.add("hidden"); $("#pwOld").value = $("#pwNew").value = ""; }
$("#btnPerfil").onclick = openPerfil;
$("#perfilClose").onclick = closePerfil;
$("#perfil").addEventListener("mousedown", (e) => { if (e.target.id === "perfil") closePerfil(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#modal").classList.contains("hidden")) closePerfil(); });
/* Contenido del círculo: la foto si hay (con las iniciales si no carga) o las iniciales */
function avatarInner(u) {
  const ini = esc(initials(u || {}));
  return u && u.foto ? `<img src="api/fotos/${u.id}?v=${encodeURIComponent(u.foto)}" alt="" data-i="${ini}" onerror="this.replaceWith(this.dataset.i)">` : ini;
}
function refreshMe() {
  applyRole();
  if (!$("#perfil").classList.contains("hidden")) loadMyAccount();
}
async function fotoJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("No pude leer la imagen")); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), N = 256, c = document.createElement("canvas");
    c.width = c.height = N;
    c.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, N, N);
    return await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
  } finally { URL.revokeObjectURL(url); }
}
$("#meFoto").onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const fd = new FormData(); fd.append("foto", await fotoJpeg(file), "foto.jpg");
    const r = await api("api/mi-foto", { method: "POST", form: fd });
    S.me.foto = r.foto; refreshMe(); toast("Foto guardada");
  } catch (err) { toast(err.message, true); }
};
$("#btnFotoDel").onclick = async () => {
  try { await run(() => api("api/mi-foto", { method: "DELETE" }), "Foto quitada"); S.me.foto = ""; refreshMe(); } catch {}
};
$("#btnPw").onclick = async () => {
  try {
    await run(() => api("api/ajustes/password", { method: "POST", json: { actual: $("#pwOld").value, nueva: $("#pwNew").value } }), "Contraseña cambiada; tus otras sesiones se cerraron");
    $("#pwOld").value = $("#pwNew").value = ""; loadMyAccount();
  } catch {}
};
/* ── Panel de nodos ───────────────────────────────────────────────────────── */
const vNum = (v) => String(v || "0").split(".").map((x) => parseInt(x, 10) || 0);
const vMenor = (a, b) => { const x = vNum(a), y = vNum(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
// Textos de la tarjeta en el idioma de quien la ve (se arman aquí: el traductor
// de la página solo cambia textos fijos y estos llevan fechas y números)
const LG = (es, en) => (window.HAMNA_LANG === "es" ? es : en);
const trTxt = (t) => (window.HAMNA_LANG !== "es" && window.hamnaT ? window.hamnaT(t || "") : t || "");
const DIAS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fechaCortaLG = (s) => {
  const d = new Date(String(s || "").replace(" ", "T"));
  if (isNaN(d)) return s || "";
  return `${LG(DIAS[d.getDay()], DIAS_EN[d.getDay()])} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const lapso = (s) => (s < 90 ? Math.max(1, Math.round(s)) + " s" : s < 5400 ? Math.round(s / 60) + " min"
  : s < 172800 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " d");
function haceTxt(s) { return LG("hace " + lapso(s), lapso(s) + " ago"); }
function nodoCard(d, p) {
  const lim = (p.alerta_min || 10) * 60;
  const est = d.propio ? "ok" : d.edad < 180 ? "ok" : d.edad < lim ? "tarde" : "caido";
  const sal = (d.salud || {}).peor, eq = d.equipo || {};
  const volt = ((d.salud || {}).checks || []).find((c) => c.id === "voltaje");
  const chips = [];
  if (eq.temp != null) chips.push(`🌡 ${Math.round(eq.temp)} °C`);
  if (volt && volt.nivel !== "nd") chips.push(volt.nivel === "ok" ? "⚡ " + LG("voltaje bien", "voltage OK") : "⚠️ " + LG("bajo voltaje", "undervoltage"));
  if (eq.disco != null) chips.push(`💾 ${LG("disco", "disk")} ${eq.disco}%`);
  if (eq.cpu != null) chips.push(`CPU ${Math.round(eq.cpu)}%`);
  const malos = ((d.salud || {}).checks || []).filter((c) => c.nivel === "aviso" || c.nivel === "grave");
  const viejo = d.version && vMenor(d.version, p.ultima_version);
  // Nodos con versión vieja no mandan «sistemas»: entonces el tipo de Ajustes, en gris
  const sis = (d.sistemas || []).length ? d.sistemas : d.tipo && d.tipo !== "auto" ? [["", d.tipo.toUpperCase()]] : [];
  const r = d.respaldo || {};
  const titulo = d.estacion || LG("Nodo ", "Node ") + d.nodo;
  const clave = d.clave || d.nodo;
  const url = webUrl(dashUrl(d));
  const ligas = [webUrl(d.url_int) ? `<a href="${esc(d.url_int)}" target="_blank" rel="noopener" title="${esc(d.url_int)}">🏠 ${LG("red local", "local network")}</a>` : "",
    webUrl(d.url_ext) ? `<a href="${esc(d.url_ext)}" target="_blank" rel="noopener" title="${esc(d.url_ext)}">🌐 internet</a>` : ""].filter(Boolean).join(" · ");
  const edad = d.propio ? LG("ahora", "now") : est === "caido" ? "⚠ " + LG("sin reportar " + haceTxt(d.edad), "no report for " + lapso(d.edad)) : haceTxt(d.edad);
  const verTit = viejo ? LG("Hay una versión más nueva: v", "A newer version is available: v") + p.ultima_version : LG("Al día", "Up to date");
  const salud = sal === "ok" ? LG("Salud bien", "Health OK") : sal === "grave" || sal === "aviso"
    ? LG("Salud", "Health") + (malos.length ? ": " + malos.map((c) => esc(trTxt(c.nombre)) + " — " + esc(trTxt(c.detalle))).join("; ") : "")
    : LG("Salud: todavía sin revisar", "Health: not checked yet");
  const resp = (r.ultimo_ok ? LG("Respaldo exitoso: ", "Backup successful: ") + esc(fechaCortaLG(r.ultimo_ok)) : LG("Sin respaldos exitosos", "No successful backups"))
    + (r.ok === false && r.fecha ? ` · <span style="color:var(--warn)">${LG("el último falló", "the last one failed")} (${esc(fechaCortaLG(r.fecha))})</span>` : "")
    + (d.recibido ? ` · ${LG("en este hub", "on this hub")}: ${esc(fechaCortaLG(d.recibido.fecha))} (${mb(d.recibido.tam)})` : "");
  return `<div class="card nodo-card ${est}" translate="no">
    <div class="nodo-head"><span class="dot ${est}"></span><div class="nodo-tit">${url
        ? `<a class="nodo-link" href="${esc(url)}" target="_blank" rel="noopener" title="${LG("Abrir el dashboard del nodo", "Open the node's dashboard")}: ${esc(url)}"><b>${esc(titulo)}</b> ↗</a>`
        : `<b>${esc(titulo)}</b>`}
      <small>${[d.propio ? LG("este hub", "this hub") : esc(d.ip || ""), ligas].filter(Boolean).join(" · ")}</small></div>
      <span class="muted nodo-edad">${esc(edad)}</span></div>
    <div class="nodo-ver">${d.nodo ? `<span class="sys-chip num" title="${LG("Número de nodo", "Node number")}">#${esc(d.nodo)}</span>` : ""}${sysChips(sis)}<span class="sys-chip ${viejo ? "old" : "aldia"}" title="${esc(verTit)}">v${esc(d.version || "?")}${viejo ? LG(" · actualizar", " · update") : ""}</span>${d.app === "ASLSCAN" ? '<span class="sys-chip">ASLSCAN</span>' : '<span class="sys-chip">HAMNA</span>'}${d.bot ? '<span class="sys-chip">🤖 bot</span>' : ""}</div>
    ${d.al_aire ? `<div class="nodo-aire">🔴 <b>${LG("Al aire", "On air")}:</b> ${esc(d.al_aire.evento)}${d.al_aire.seccion ? ` · ${esc(d.al_aire.i)}/${esc(d.al_aire.n)} ${esc(d.al_aire.seccion)}` : ""} · ${LG("faltan", "remaining")} ${fmt(d.al_aire.falta)}</div>`
      : d.proximo ? `<div class="meta">📅 ${esc(d.proximo.evento)}${d.proximo.num ? " " + esc(d.proximo.num) : ""} · ${esc(fechaCortaLG(d.proximo.fecha))}</div>` : d.app === "ASLSCAN" ? "" : `<div class="meta muted">${LG("Sin eventos programados", "No scheduled events")}</div>`}
    ${d.grabando ? `<div class="meta" style="color:var(--danger)">⏺ ${LG("Grabando", "Recording")} «${esc(d.grabando.titulo)}» · ${fmt(d.grabando.dur)}</div>` : ""}
    ${chips.length ? `<div class="nodo-chips">${chips.map((c) => `<span>${esc(c)}</span>`).join("")}</div>` : ""}
    <div class="meta">${sal === "grave" ? "❌" : sal === "aviso" ? "⚠️" : sal === "ok" ? "✅" : "➖"} ${salud}</div>
    <div class="meta">💾 ${resp}</div>
    ${isAdmin() ? `<div class="actions"><button type="button" class="btn sm accent-soft" data-editurl="${esc(clave)}" data-int="${esc(d.url_int || "")}" data-ext="${esc(d.url_ext || "")}" data-nombre="${esc(titulo)}">✏️ ${LG("Editar", "Edit")}</button>` : ""}${!d.propio && isAdmin() ? `<button type="button" class="btn sm danger-soft" data-quitar="${esc(d.nodo)}" title="${LG("Si el nodo sigue reportando, vuelve a aparecer en un minuto", "If the node keeps reporting, it comes back within a minute")}">🗑 ${LG("Quitar del panel", "Remove from panel")}</button>` : ""}${isAdmin() ? "</div>" : ""}
  </div>`;
}
// Solo enlaces http(s): nunca javascript:, data:…
const webUrl = (u) => /^https?:\/\//i.test(String(u || "")) ? String(u) : "";
// Desde la red de la casa conviene la dirección interna; desde fuera, la de internet
function dashUrl(d) {
  const h = location.hostname;
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(h);
  return local ? d.url_int || d.url_ext || "" : d.url_ext || d.url_int || "";
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-editurl]");
  if (!b) return;
  openModal(LG("Dashboard de ", "Dashboard of ") + b.dataset.nombre, `<form id="urlForm" autocomplete="off" translate="no">
    <label>${LG("Dirección en la red local", "Local network address")}<input name="url_int" value="${esc(b.dataset.int)}" placeholder="http://192.168.1.5/supermon/">
      <small>${LG("Se usa cuando abres esta página desde tu red (192.168…, 10…).", "Used when you open this page from your own network (192.168…, 10…).")}</small></label>
    <label>${LG("Dirección de internet", "Internet address")}<input name="url_ext" value="${esc(b.dataset.ext)}" placeholder="https://minodo.ddns.net/supermon/">
      <small>${LG("Se usa cuando abres esta página desde fuera. Déjala vacía si no tiene.", "Used when you open this page from outside. Leave it empty if there is none.")}</small></label>
    <p class="muted" style="font-size:.84rem">${LG("Al hacer clic en el nombre del nodo se abre su dashboard en otra pestaña.", "Clicking the node's name opens its dashboard in a new tab.")}</p>
    <div class="modal-actions"><button type="button" class="btn" id="urlNo">${LG("Cancelar", "Cancel")}</button>
      <button type="submit" class="btn primary">${LG("Guardar", "Save")}</button></div></form>`);
  $("#urlNo").onclick = closeModal;
  $("#urlForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api("api/nodos/" + encodeURIComponent(b.dataset.editurl) + "/urls", { method: "PUT", json: { url_int: f.url_int.value, url_ext: f.url_ext.value } });
      closeModal(); toast(LG("Direcciones guardadas", "Addresses saved")); loadNodos();
    } catch (err) { toast(err.message, true); }
  };
});
async function loadNodos() {
  clearTimeout(S.nodosT);
  let p;
  try { p = await api("api/nodos"); } catch (e) { $("#nodosList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  S.nodos = p;
  const todos = [p.este].concat(p.nodos);
  $("#nodosList").innerHTML = todos.map((d) => nodoCard(d, p)).join("");
  const caidos = p.nodos.filter((d) => d.edad >= (p.alerta_min || 10) * 60).length;
  const n = p.nodos.length;
  $("#nodosSub").textContent = !n ? LG("Estado de los nodos que reportan a este hub", "Status of the nodes that report to this hub")
    : LG(`${n} ${n > 1 ? "nodos reportan" : "nodo reporta"} a este hub`, `${n} node${n > 1 ? "s report" : " reports"} to this hub`)
      + (caidos ? LG(` · ${caidos} sin reportar`, ` · ${caidos} not reporting`) : "");
  $("#nodosHelp").setAttribute("translate", "no");
  $("#nodosHelp").innerHTML = p.nodos.length
    ? LG("Se actualiza solo cada 30 s. Cada nodo manda su estado cada minuto.", "Refreshes by itself every 30 s. Each node sends its status every minute.")
    : LG("Ningún otro nodo reporta todavía. En cada nodo: <b>Ajustes → Sistema → Panel de nodos</b> (en HAMNA Web: Ajustes → Nodo) → «Reportar el estado de este nodo a un hub» (si ya manda su respaldo a este hub, basta con marcar la casilla).",
      "No other node reports yet. On each node: <b>Settings → System → Node panel</b> (in HAMNA Web: Settings → Node) → “Report this node's status to a hub” (if it already sends its backup to this hub, just tick the box).");
  if (S.tab === "nodos") S.nodosT = setTimeout(() => { if (S.tab === "nodos" && !document.hidden) loadNodos(); }, 30000);
}
$("#btnNodosReload").onclick = loadNodos;
$("#nodosList").onclick = async (e) => {
  const b = e.target.closest("[data-quitar]"); if (!b) return;
  if (!(await confirmBox(LG(`¿Quitar el nodo ${b.dataset.quitar} del panel? Si sigue reportando, vuelve a aparecer en un minuto.`,
    `Remove node ${b.dataset.quitar} from the panel? If it keeps reporting, it comes back within a minute.`), LG("Quitar", "Remove")))) return;
  try { await run(() => api("api/nodos/" + encodeURIComponent(b.dataset.quitar), { method: "DELETE" }), "Quitado del panel"); loadNodos(); } catch {}
};
$("#btnHubProbe").onclick = async () => {
  const f = $("#setForm"), m = $("#hubMsg"), b = $("#btnHubProbe");
  busy(b, true, "Probando…"); m.textContent = "";
  try {
    const r = await api("api/hub/probar", { method: "POST", json: { url: f.hub_url.value, codigo: f.hub_token.value } });
    if (f.hub_url.value.trim()) f.hub_pin.value = r.huella || "";
    m.textContent = `✅ Conecta con ${r.estacion || "el hub"}${r.nodo ? " (nodo " + r.nodo + ")" : ""} · v${r.version}. Guarda los ajustes.`;
  } catch (e) { m.textContent = "❌ " + e.message; } finally { busy(b, false); }
};
async function loadHubSt() {
  try {
    const h = await api("api/hub");
    if (!h.activo) return;
    $("#hubMsg").textContent = h.error ? "⚠ " + h.error : h.ultimo_ok ? `✅ Reportando a ${h.hub || h.url} · último latido ${haceTxt(Date.now() / 1000 - h.ultimo_ok)}` : "Enviando el primer latido…";
  } catch {}
}
const SALUD_ICO = { ok: "✅", nd: "➖", aviso: "⚠️", grave: "❌" };
/* ── Cambios de Asterisk sin aplicar ─────────────────────────────────────────
   Cuando rpt.conf cambió después de que arrancó Asterisk (un código DTMF, un tono o una edición a mano),
   una franja en todas las pestañas lo dice; el administrador lo aplica desde ahí. */
function renderAsterisk(a) {
  const box = $("#astBanner");
  if (!box) return;
  S.asterisk = a || {};
  const ap = (a && a.aplicando) || {};
  const aplicando = ap.estado === "aplicando";
  // En Ajustes → DTMF y → Tonos ya hay la misma franja dentro de la pantalla
  const propia = S.tab === "ajustes" && ["dtmf", "tonos"].includes(S.setSec);
  if (!a || !a.disponible || propia || (!a.pendiente && !aplicando && !ap.estado)) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  if (aplicando) {
    box.innerHTML = `<b>⏳ ${esc(ap.mensaje || LG("Aplicando…", "Applying…"))}</b><div class="muted" style="font-size:.84rem">${LG("Los enlaces se cortan unos segundos y se reconectan solos.", "Links drop for a few seconds and reconnect by themselves.")}</div>`;
    return;
  }
  if (!a.pendiente) {   // resultado de la última vez
    box.innerHTML = `<b>${ap.estado === "ok" ? "✅" : "❌"} ${esc(ap.mensaje || "")}</b>`;
    box.classList.toggle("new", ap.estado === "error");
    return;
  }
  box.classList.add("new");
  const admin = isAdmin();
  const fallo = ap.estado === "error" ? `<div class="err" style="margin-top:4px">❌ ${esc(ap.mensaje || "")}</div>` : "";
  box.innerHTML = `<div class="upd-head"><div><b>⚠ ${LG("rpt.conf tiene cambios que Asterisk todavía no carga", "rpt.conf has changes Asterisk hasn't loaded yet")}</b>${fallo}
      <div class="muted" style="font-size:.84rem">${LG("Los códigos DTMF y los tonos nuevos funcionan hasta reiniciar Asterisk. Los enlaces se cortan unos segundos y se reconectan solos; si hay un anuncio al aire, espera a que termine.", "New DTMF codes and tones work only after Asterisk restarts. Links drop for a few seconds and reconnect by themselves; if an announcement is on the air, it waits for it to finish.")}</div></div>
    ${admin ? (a.puede ? `<button type="button" class="btn sm primary" id="astAplicar">${LG("Aplicar ahora", "Apply now")}</button>`
      : `<span class="muted">${LG("Este nodo no permite reiniciar Asterisk desde la página: hazlo desde la terminal.", "This node can't restart Asterisk from the page: do it from the terminal.")}</span>`)
      : `<span class="muted">${LG("Pídele a un administrador que lo aplique.", "Ask an administrator to apply it.")}</span>`}</div>`;
  const b = $("#astAplicar");
  if (b) b.onclick = () => aplicarAsterisk();
}
async function aplicarAsterisk(preguntar = true) {
  if (preguntar && !(await confirmBox(LG("Se va a reiniciar Asterisk para que tome los cambios de rpt.conf. Los enlaces se cortan unos segundos y se reconectan solos. Si el nodo no vuelve, se regresa la configuración anterior. ¿Continuar?",
    "Asterisk will restart to load the rpt.conf changes. Links drop for a few seconds and reconnect by themselves. If the node doesn't come back, the previous configuration is restored. Continue?"), LG("Reiniciar Asterisk", "Restart Asterisk")))) return;
  try { await api("api/asterisk/aplicar", { method: "POST" }); } catch (err) { return toast(err.message, true); }
  poll();
  if (S.setSec === "dtmf" && typeof loadDtmf === "function") loadDtmf();
}
/* Justo después de guardar algo que cambia rpt.conf: preguntar si se aplica ya, en lugar de un aviso que se va solo */
async function ofrecerAplicar(que) {
  if (!isAdmin() || !(S.asterisk || {}).disponible) return;
  try { renderAsterisk((await api("api/status")).asterisk); } catch {}
  const a = S.asterisk || {};
  if (!a.pendiente) return;
  if (!a.puede) return toast(LG(`${que} quedó en rpt.conf. Funciona hasta reiniciar Asterisk (desde la terminal en este nodo).`, `${que} is in rpt.conf. It works only after Asterisk restarts (from the terminal on this node).`));
  if (await confirmBox(LG(`${que} quedó guardado en rpt.conf, pero Asterisk lo lee hasta que se reinicia. ¿Reiniciar Asterisk ahora? Los enlaces se cortan unos segundos y se reconectan solos. Si eliges Cancelar, queda una franja arriba para aplicarlo después.`,
    `${que} was saved to rpt.conf, but Asterisk only reads it after a restart. Restart Asterisk now? Links drop for a few seconds and reconnect by themselves. If you cancel, a banner at the top lets you apply it later.`), LG("Reiniciar ahora", "Restart now"), false)) aplicarAsterisk(false);
}
function renderHealthBadge(worst) {
  const b = $("#monHealth");
  if (!b) return;
  const bad = worst === "aviso" || worst === "grave";
  b.classList.toggle("hidden", !bad);
  b.classList.toggle("bad", worst === "grave");
  b.textContent = bad ? SALUD_ICO[worst] + " " + (window.HAMNA_LANG === "es" ? "Revisar" : "Check") : "";
  b.title = window.HAMNA_LANG === "es" ? "La salud del equipo necesita atención: ver Ajustes → Sistema" : "The node's health needs attention: see Settings → System";
}
$("#monHealth").onclick = () => { S.setSec = "sistema"; showTab("ajustes"); };
async function loadHealth(force) {
  const box = $("#healthBox");
  if (!box) return;
  let d;
  try { d = force ? await api("api/salud/revisar", { method: "POST" }) : await api("api/salud"); }
  catch (e) { box.innerHTML = `<span class="muted">${esc(e.message)}</span>`; return; }
  renderHealthBadge(d.peor);
  const rows = d.checks.map((c) => `<li class="h-${c.nivel}"><span class="d"><span>${SALUD_ICO[c.nivel]}</span> <span>${esc(c.nombre)}</span></span>
      <span>${esc(c.detalle)}${c.consejo ? `<br><i class="muted">${esc(c.consejo)}</i>` : ""}</span></li>`).join("");
  box.className = "upd-box" + (d.peor === "grave" || d.peor === "aviso" ? " new" : "");
  box.innerHTML = `<div class="upd-head"><div><b>${d.peor === "grave" ? "❌ El equipo necesita atención" : d.peor === "aviso" ? "⚠️ Hay algo que revisar en el equipo" : d.checks.length ? "✅ El equipo está bien" : "Revisando el equipo…"}</b>
      <div class="muted" style="font-size:.84rem">Salud del equipo${d.actualizado ? " · revisado " + esc(d.actualizado) : ""} · se revisa cada minuto</div></div>
      ${isAdmin() ? `<button type="button" class="btn sm" id="btnHealth">↻ Revisar ahora</button>` : ""}</div>
    ${rows ? `<ul class="upd-list">${rows}</ul>` : ""}`;
  const b = $("#btnHealth");
  if (b) b.onclick = async () => { busy(b, true, "Revisando…"); await loadHealth(true); };
}
/* ── Respaldo y restauración ──────────────────────────────────────────────── */
const mb = (b) => (b / 1048576 < 10 ? (b / 1048576).toFixed(1) : Math.round(b / 1048576)) + " MB";
/* Sub-pestañas de Respaldo */
try { S.bkSub = localStorage.getItem("aslscan.bksub") || "auto"; } catch { S.bkSub = "auto"; }
function showBkSub(k) {
  S.bkSub = k;
  try { localStorage.setItem("aslscan.bksub", k); } catch {}
  $$("#bkTabs button").forEach((b) => b.classList.toggle("active", b.dataset.sub === k));
  $$("#setForm .subpane").forEach((p) => p.classList.toggle("hidden", p.dataset.sub !== k));
  if (S.setSec === "respaldo") $("#saveBar").classList.toggle("hidden", k === "manual");
}
$$("#bkTabs button").forEach((b) => (b.onclick = () => showBkSub(b.dataset.sub)));
async function loadRespaldo() {
  showBkSub(S.bkSub || "auto");
  loadAutoBackup(); loadRecv();
  let d;
  try { d = await api("api/respaldo"); } catch (e) { $("#bkSize").textContent = e.message; return; }
  $("#bkSize").textContent = `Tamaño aproximado: ${mb(d.base)}`;
}
$("#btnBackup").onclick = () => toast("Preparando el respaldo; la descarga empieza en unos segundos…");
$("#bkSinClaves").onchange = (e) => {
  const b = $("#btnBackup");
  if (!b.dataset.base) b.dataset.base = b.getAttribute("href");
  const base = b.dataset.base;
  b.setAttribute("href", e.target.checked ? base + (base.includes("?") ? "&" : "?") + "sin_claves=1" : base);
};
$("#btnRestore").onclick = async () => {
  const f = $("#bkFile").files[0];
  if (!f) { toast("Elige el archivo de respaldo", true); return; }
  if (!(await confirmBox(`¿Restaurar «${f.name}»? Se reemplazan los usuarios, los favoritos y los ajustes de este nodo; ASLSCAN se reiniciará y tendrás que entrar de nuevo.`, "Sí, restaurar"))) return;
  const btn = $("#btnRestore"), msg = $("#bkMsg");
  busy(btn, true, "Restaurando…");
  const fd = new FormData();
  fd.append("conservar_nodo", $("#bkKeepNode").checked ? "1" : "0");
  fd.append("archivo", f);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "api/respaldo/restaurar");
  xhr.setRequestHeader("X-ASLSCAN", "1");
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) msg.textContent = e.loaded < e.total
      ? `Subiendo… ${Math.round(e.loaded * 100 / e.total)} %` : "Revisando y restaurando…";
  };
  xhr.onload = () => {
    let r = null;
    try { r = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status !== 200 || !r || r.ok === false) {
      busy(btn, false); msg.textContent = "";
      toast((r && r.error) || `Error ${xhr.status}`, true); return;
    }
    msg.textContent = `✅ Restaurado (nodo ${r.nodo || "?"}, ${r.fecha}). Reiniciando ASLSCAN…` + (r.sin_claves ? ` · 🔑 ${LG("El respaldo venía sin claves", "The backup came without keys")}${r.claves_conservadas ? LG(`: se conservaron ${r.claves_conservadas} de este nodo`, `: ${r.claves_conservadas} kept from this node`) : LG(": ponlas en Ajustes", ": set them in Settings")}` : "");
    setTimeout(() => location.reload(), 9000);
  };
  xhr.onerror = () => { busy(btn, false); msg.textContent = ""; toast("Se cortó la conexión al subir el respaldo", true); };
  xhr.send(fd);
};
/* ── Respaldo automático ─────────────────────────────────────────────────── */
const fechaTs = (t) => (t ? new Date(t * 1000).toLocaleString() : "—");
const DEST = { nodo: "otro nodo", nube: "nube", telegram: "Telegram" };
async function loadAutoBackup() {
  let d;
  try { d = await api("api/autorespaldo"); } catch (e) { $("#abStatus").textContent = e.message; return; }
  const u = (d.estado || {}).ultimo;
  let html = "";
  if (d.corriendo) html = `<b>⏳ Haciendo un respaldo…</b>`;
  else if (u) {
    const res = Object.entries(u.resultados || {}).map(([k, v]) =>
      `<li><span class="d">${v.ok ? "✅" : "❌"} ${esc(DEST[k] || k)}</span><span translate="no">${esc(v.detalle || "")}</span></li>`).join("");
    html = `<b>${u.ok ? "✅" : "❌"} ${esc(u.fecha)}</b>
      <div class="muted" style="font-size:.84rem">${esc(u.origen)}${u.tam ? ` · ${mb(u.tam)}` : ""}${u.nota ? " · " + esc(u.nota) : ""}</div>
      ${res ? `<ul class="upd-list">${res}</ul>` : ""}`;
  } else html = `<span class="muted">Todavía no se ha hecho ningún respaldo automático.</span>`;
  $("#abStatus").innerHTML = html;
  renderCloud(d);
  const t = d.telegram || {};
  $("#abTg").innerHTML = !t.configurado ? "⚠ Primero configura el bot de Telegram en Ajustes → Telegram."
    : t.admins.length ? `✅ Llega a: <b>${t.admins.map(esc).join(", ")}</b>`
    : "⚠ Ningún administrador tiene su Telegram vinculado. Vincúlalo en Mi perfil (clic en tu foto o nombre).";
  clearTimeout(loadAutoBackup._t);
  if (d.corriendo) loadAutoBackup._t = setTimeout(() => { if (S.setSec === "respaldo") loadAutoBackup(); }, 3000);
}
function renderCloud(d) {
  const box = $("#abCloud"), name = { drive: "Google Drive", onedrive: "OneDrive" };
  if (!d.rclone) {
    box.innerHTML = `<b>Falta rclone en este nodo</b>
      <p class="muted" style="margin:4px 0">rclone es el programa que sube los respaldos a Google Drive u OneDrive. Para instalarlo, en la terminal del nodo:</p>
      <pre translate="no">sudo apt install rclone</pre>
      <p class="muted" style="margin:4px 0">Si apt no lo encuentra (por ejemplo en HamVOIP):</p>
      <pre translate="no">curl https://rclone.org/install.sh | sudo bash</pre>`;
    return;
  }
  if (d.nube) {
    box.innerHTML = `<div class="upd-head"><div><b>✅ Conectado a ${esc(name[d.nube] || d.nube)}</b>
      <div class="muted" style="font-size:.84rem">Los respaldos van a <span translate="no">${esc(d.nube_carpeta)}</span> · <span translate="no">${esc(d.rclone)}</span></div></div>
      <button type="button" class="btn sm ghost" id="btnCloudDel">Desconectar</button></div>`;
    $("#btnCloudDel").onclick = async () => {
      if (!(await confirmBox("¿Desconectar la nube? Los respaldos que ya están ahí no se borran."))) return;
      await run(() => api("api/autorespaldo/nube", { method: "DELETE" }), "Nube desconectada");
      loadAutoBackup();
    };
    return;
  }
  box.innerHTML = `<b>Conectar con la nube</b>
    <ol class="muted" style="margin:6px 0;padding-left:20px;font-size:.88rem">
      <li>En tu computadora instala rclone (<a href="https://rclone.org/downloads/" target="_blank" rel="noopener">rclone.org/downloads</a>).</li>
      <li>En una terminal de tu computadora corre el comando de abajo. Se abre el navegador para que autorices con tu cuenta.</li>
      <li>Copia todo el texto que aparece entre <code>---></code> y <code><---</code> y pégalo aquí.</li>
    </ol>
    <label>Servicio<select id="cloudTipo"><option value="drive">Google Drive</option><option value="onedrive">OneDrive</option></select></label>
    <pre translate="no" id="cloudCmd">rclone authorize "drive"</pre>
    <label>Texto que te dio rclone<textarea id="cloudTok" rows="3" placeholder='{"access_token":"…","token_type":"Bearer","refresh_token":"…","expiry":"…"}' translate="no"></textarea></label>
    <div class="row gap"><button type="button" class="btn primary sm" id="btnCloudSet">Conectar</button></div>`;
  $("#cloudTipo").onchange = () => { $("#cloudCmd").textContent = `rclone authorize "${$("#cloudTipo").value}"`; };
  $("#btnCloudSet").onclick = async () => {
    const b = $("#btnCloudSet"); busy(b, true, "Conectando…");
    try {
      await run(() => api("api/autorespaldo/nube", { method: "POST", json: { tipo: $("#cloudTipo").value, token: $("#cloudTok").value } }),
        "Nube conectada");
      loadAutoBackup();
    } catch {} finally { busy(b, false); }
  };
}
$("#btnAbProbe").onclick = async () => {
  const f = $("#setForm"), b = $("#btnAbProbe"), msg = $("#abProbeMsg");
  busy(b, true, "Probando…"); msg.textContent = "";
  try {
    const r = await api("api/autorespaldo/probar-nodo", { method: "POST", json: { url: f.ab_node_url.value, codigo: f.ab_node_token.value } });
    f.ab_node_pin.value = r.huella || "";
    msg.textContent = `✅ Conectado con ${r.estacion || "el nodo"}${r.nodo ? " · nodo " + r.nodo : ""} (v${r.version}, ${r.libre_mb} MB libres). Guarda los ajustes.`;
  } catch (e) { msg.textContent = "❌ " + e.message; }
  finally { busy(b, false); }
};
$("#setForm").ab_node_url.addEventListener("input", () => { $("#setForm").ab_node_pin.value = ""; });
$("#btnAbNow").onclick = async () => {
  // Primero se guardan los ajustes del respaldo tal como están en pantalla
  const f = $("#setForm"), data = {};
  for (const el of f.elements) {
    if (!el.name || !el.name.startsWith("ab_")) continue;
    if (el.type === "checkbox") data[el.name] = el.checked;
    else if ("secret" in el.dataset) { if (el.value.trim()) data[el.name] = el.value.trim(); }
    else data[el.name] = el.value;
  }
  try {
    const r = await api("api/ajustes", { method: "PUT", json: data });
    S.cfg = r.ajustes;
    await run(() => api("api/autorespaldo/ahora", { method: "POST", json: { audios: "no" } }), "Respaldo iniciado");
  } catch (e) { toast(e.message, true); }
  loadAutoBackup();
};
/* Recibir respaldos de otros nodos */
async function loadRecv() {
  const box = $("#recvBox");
  let d;
  try { d = await api("api/respaldos-recibidos"); } catch (e) { box.textContent = e.message; return; }
  const codes = d.codigos.map((c) => `<li><span class="d">${esc(c.etiqueta || "(sin nombre)")}</span>
      <span>Creado ${esc(fechaTs(c.creado))} · ${c.ultimo_uso ? `último respaldo ${esc(fechaTs(c.ultimo_uso))} del nodo ${esc(c.ultimo_nodo)} (${esc(c.ultima_ip)})` : "sin usar"}</span>
      <button type="button" class="btn sm ghost" data-del="${c.id}">Quitar</button></li>`).join("");
  const nodos = d.nodos.map((n) => `<div class="upd-box"><b>Nodo ${esc(n.nodo)}</b>${n.estacion ? ` · ${esc(n.estacion)}` : ""}
      <div class="muted" style="font-size:.84rem">${n.ultimo ? `Último: ${esc(n.ultimo)} desde ${esc(n.ip || "?")} · v${esc(n.version || "?")}` : ""}</div>
      <ul class="upd-list">${n.archivos.map((a) => `<li><span class="d">${esc(a.fecha)}</span><span><a href="api/respaldos-recibidos/${encodeURIComponent(n.nodo)}/${encodeURIComponent(a.nombre)}" download translate="no">${esc(a.nombre)}</a> · ${mb(a.tam)}</span></li>`).join("")}</ul></div>`).join("");
  box.innerHTML = `<h4>Códigos de acceso</h4>
    ${codes ? `<ul class="upd-list">${codes}</ul>` : `<p class="muted">No hay códigos. Crea uno para cada nodo que mandará respaldos aquí.</p>`}
    <div class="row gap wrap" style="margin:8px 0 14px"><input id="recvLabel" placeholder="Nombre (p. ej. nodo 58788)" style="max-width:260px"><button type="button" class="btn sm" id="btnRecvNew">+ Nuevo código</button></div>
    <h4>Respaldos guardados</h4>
    ${nodos || `<p class="muted">Todavía no ha llegado ningún respaldo.</p>`}`;
  $$("[data-del]", box).forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox("¿Quitar este código? El nodo que lo usa ya no podrá mandar respaldos aquí. Los respaldos guardados no se borran."))) return;
    await run(() => api("api/respaldos-recibidos/codigos/" + b.dataset.del, { method: "DELETE" }), "Código quitado");
    loadRecv();
  }));
  $("#btnRecvNew").onclick = async () => {
    const r = await run(() => api("api/respaldos-recibidos/codigos", { method: "POST", json: { etiqueta: $("#recvLabel").value } }));
    const url = location.origin + location.pathname.replace(/[^/]*$/, "");
    openModal("Código para recibir respaldos", `<p>En el nodo que mandará los respaldos (ASLSCAN o HAMNA Web), ve a Ajustes → Respaldo → Automático → «A otro nodo» y pega:</p>
      <label>Dirección del nodo destino<input readonly value="${esc(url)}" translate="no"></label>
      <label>Código de acceso<input readonly value="${esc(r.codigo)}" translate="no" id="newRecvCode"></label>
      <p class="muted">Copia el código ahora: por seguridad no se vuelve a mostrar.</p>
      <div class="modal-actions"><button class="btn" id="cpRecv">Copiar código</button><button class="btn primary" id="okRecv">Listo</button></div>`);
    $("#cpRecv").onclick = () => { const i = $("#newRecvCode"); i.select(); try { navigator.clipboard.writeText(i.value); toast("Código copiado"); } catch { document.execCommand("copy"); } };
    $("#okRecv").onclick = () => closeModal();
    loadRecv();
  };
}
/* ── Actualizaciones (GitHub) ─────────────────────────────────────────────── */
function updCmd(d) {
  return d.sabor === "hamvoip" ? "/opt/aslscan/update.sh" : "sudo /opt/aslscan/update.sh";
}
async function loadUpdates(force) {
  const box = $("#updBox");
  if (!box) return;
  if (!isAdmin()) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  if (force) box.innerHTML = '<p class="muted">Buscando actualizaciones…</p>';
  let d;
  try { d = await api("api/actualizaciones" + (force ? "?forzar=1" : "")); }
  catch (e) {
    markUpdate(null);
    box.className = "upd-box";
    box.innerHTML = `<div class="upd-head"><span class="muted">${esc(e.message)}</span>
      <button type="button" class="btn sm" id="btnUpd">↻ Buscar de nuevo</button></div>`;
    $("#btnUpd").onclick = () => loadUpdates(true); return;
  }
  markUpdate(d);
  box.className = "upd-box" + (d.hay_actualizacion ? " new" : "");
  box.innerHTML = `<div class="upd-head">
      <div>${d.hay_actualizacion ? `<b>Hay una versión nueva: v${esc(d.ultima)}</b>` : `<b>ASLSCAN está al día</b>`}
        <div class="muted" style="font-size:.84rem">Instalada: v${esc(d.instalada)} · En GitHub: v${esc(d.ultima || "?")} · Consultado: ${esc(d.consultado)}</div></div>
      <div class="row gap"><a class="btn sm ghost" href="${esc(d.notas || d.url)}" target="_blank" rel="noopener">GitHub ↗</a>
        <button type="button" class="btn sm" id="btnUpd">↻ Buscar de nuevo</button></div></div>
    ${d.cambios.length ? `<ul class="upd-list">${d.cambios.map((c) =>
      `<li><span class="d">${esc(c.fecha)}</span><span>${esc(c.titulo)}</span></li>`).join("")}</ul>` : ""}
    ${d.hay_actualizacion ? `<div class="upd-cmd">Para instalarla, en la terminal del nodo:
      <pre translate="no">${esc(updCmd(d))}</pre>
      <span class="muted">Conserva los datos, usuarios y ajustes.</span></div>` : ""}`;
  $("#btnUpd").onclick = () => loadUpdates(true);
}
/* Etiqueta de versión: verde = al día, ámbar = hay versión nueva, gris = sin saber */
function markUpdate(d) {
  const v = $("#appVer"), es = window.HAMNA_LANG === "es";
  const nueva = !!(d && d.hay_actualizacion), aldia = !!(d && d.ultima && !d.hay_actualizacion);
  v.classList.toggle("has-update", nueva);
  v.classList.toggle("up-to-date", aldia);
  v.title = nueva ? (es ? `Hay una versión nueva: v${d.ultima}` : `A new version is available: v${d.ultima}`)
    : aldia ? (es ? "ASLSCAN está al día" : "ASLSCAN is up to date") : "";
}
$("#appVer").onclick = () => { if ($("#appVer").classList.contains("has-update")) { S.setSec = "sistema"; showTab("ajustes"); } };

async function loadSistema() {
  S.info = null;
  loadUpdates(false);
  loadHealth(false);
  const i = await getInfo();
  const be = i.backend || {};
  const rows = [["Versión", "ASLSCAN " + i.version],
    ["Sistema", { asl3: "AllStarLink 3", hamvoip: "HamVOIP", asl: "AllStarLink" }[i.sabor] || (i.detectado || "").toUpperCase()],
    ["Nodo", be.node || be.stationid || "—"], ["Asterisk", be.asterisk], ["Nodo responde", be.nodo_ok == null ? null : be.nodo_ok ? "Sí" : "No"],
    ["Zona horaria", i.zona_horaria], ["Espacio libre", i.disco_libre_mb + " MB"], ["Error", be.error]].filter((r) => r[1] != null && r[1] !== "");
  $("#sysInfo").innerHTML = `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
  if (S.status) renderLive(S.status.envivo);
  loadVcon(S.cfg && S.cfg.backend && S.cfg.backend !== "auto" ? S.cfg.backend : i.detectado);
}

/* ── Aviso: la página se abrió por http sin cifrar desde otro equipo ──────── */
(function avisoHttp() {
  const h = location.hostname;
  if (location.protocol !== "http:" || h === "localhost" || h === "127.0.0.1" || h === "[::1]") return;
  let cerrado = false; try { cerrado = sessionStorage.getItem("aslscan.http") === "1"; } catch {}
  if (cerrado) return;
  const d = document.createElement("div");
  d.className = "http-aviso";
  const seguro = esc("https://" + h + "/aslscan/");
  d.innerHTML = `<span>🔓 ${LG(`Entraste por http sin cifrar: tu contraseña y tu sesión viajan sin protección por la red. Úsalo así solo dentro de tu casa; desde fuera entra por ${seguro} o por un túnel SSH.`,
    `You're on plain http: your password and session travel unprotected over the network. Use it like this only at home; from outside use ${seguro} or an SSH tunnel.`)}</span><button type="button" aria-label="${LG("Cerrar", "Close")}">✕</button>`;
  d.querySelector("button").onclick = () => { d.remove(); try { sessionStorage.setItem("aslscan.http", "1"); } catch {} };
  document.body.prepend(d);
})();

/* ── Tema claro / oscuro ─────────────────────────────────────────────────── */
function applyTheme(th) {
  if (th === "light" || th === "dark") document.documentElement.dataset.theme = th;
  else delete document.documentElement.dataset.theme;
}
try { applyTheme(localStorage.getItem("aslscan.theme")); } catch {}
$$(".live-btn").forEach((b) => { b.onclick = () => (LIVE.on ? liveStop() : liveStart()); });
$("#btnTheme").onclick = () => {
  const cur = document.documentElement.dataset.theme ||
    (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  const next = cur === "light" ? "dark" : "light";
  applyTheme(next);
  try { localStorage.setItem("aslscan.theme", next); } catch {}
};

/* ── Conexiones: nodos conectados ──────────────────────────────────────────────
   Se consulta cada 4 s solo con esta pestaña abierta y visible. */
const SES_EVERY = 4000;
const ICON_NODE = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4"/></svg>';
function stopSesiones() { clearTimeout(S.sesTimer); clearInterval(S.sesTick); S.sesTimer = S.sesTick = null; }
async function loadSesiones() {
  clearTimeout(S.sesTimer);
  if (S.tab !== "conexiones" || document.hidden) return;
  try {
    const q = S.sesNodo ? "?nodo=" + encodeURIComponent(S.sesNodo) : "";
    S.ses = await api("api/sesiones" + q); S.sesAt = Date.now();
    renderSesiones();
    loadHist();
  } catch (e) {
    $("#sesList").innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
  if (!S.sesTick) S.sesTick = setInterval(tickSesiones, 1000);
  // IRLP: COS y PTT cambian rápido, se leen más seguido
  S.sesTimer = setTimeout(loadSesiones, S.ses && S.ses.sistema === "irlp" ? 1500 : SES_EVERY);
}
const fmtUp = (s) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min ${String(s % 60).padStart(2, "0")} s`;
};
function tickSesiones() {
  if (!S.ses || document.hidden) return;
  const add = Math.floor((Date.now() - S.sesAt) / 1000);
  $$("#sesList [data-secs]").forEach((el) => (el.textContent = fmtUp(+el.dataset.secs + add)));
}
function renderSesiones() {
  const s = S.ses;
  const sel = $("#sesNodo");
  if ((s.nodos_locales || []).length > 1) {
    sel.innerHTML = s.nodos_locales.map((n) => `<option ${n === s.nodo ? "selected" : ""}>${esc(n)}</option>`).join("");
    sel.classList.remove("hidden");
  } else sel.classList.add("hidden");
  $("#sesConnect").classList.toggle("hidden", s.sistema !== "asl");
  $("#aslBuscar").classList.toggle("hidden", s.sistema !== "asl");
  if (S.bus) renderBuscar();
  $("#irlpCtl").classList.toggle("hidden", s.sistema !== "irlp");
  if (s.sistema === "irlp") renderIrlpCtl(s);
  renderAslFavs(s);
  if (s.sistema !== "asl" && s.sistema !== "irlp") {
    $("#sesStats").innerHTML = "";
    $("#sesList").innerHTML = `<p class="empty">En modo simulado no hay enlaces que mostrar.</p>`;
    $("#sesRedWrap").classList.add("hidden");
    return;
  }
  const loc = s.local || {};
  $("#sesSub").textContent = `Nodo ${s.nodo}${loc.indicativo ? " · " + loc.indicativo : ""} — el nodo y sus conexiones en este momento`;
  const estado = s.tx ? ["Transmitiendo", "tx"] : s.rx ? ["Recibiendo", "rx"] : ["En reposo", ""];
  const talking = s.enlaces.filter((e) => e.transmitiendo);
  const line = (on, label, cls) => `<span class="chip ${on ? cls : ""}">${label} ${on == null ? "?" : on ? "●" : "○"}</span>`;
  $("#sesStats").innerHTML = s.sistema === "irlp" ? `
    <div class="stat"><div class="k">IRLP</div><div class="v sm">${s.activo ? "Conectado a " + esc(s.activo) : "Sin conexión"}</div>${s.detalle ? `<div class="d">${esc(s.detalle)}</div>` : ""}</div>
    <div class="stat ${estado[1]}"><div class="k">Radio</div><div class="v sm">${estado[0]}</div>
      <div class="d row gap">${line(s.cos, "COS", "ok")}${line(s.ptt, "PTT", "live")}</div></div>` : `
    <div class="stat"><div class="k">Enlaces directos</div><div class="v">${s.enlaces.length}</div>
      <div class="d">${s.enlaces.filter((e) => e.direccion === "IN").length} entrantes · ${s.enlaces.filter((e) => e.direccion === "OUT").length} salientes</div></div>
    <div class="stat"><div class="k">Nodos en la red</div><div class="v">${s.total_red}</div><div class="d">alcanzables a través de los enlaces</div></div>
    <div class="stat ${estado[1]}"><div class="k">Estado del nodo</div><div class="v sm">${estado[0]}</div>
      <div class="d">${talking.length ? "Habla: " + talking.map((e) => esc(e.indicativo || e.nodo)).join(", ") : "Nadie transmitiendo"}</div></div>`;
  if (!s.enlaces.length) {
    $("#sesList").innerHTML = `<p class="empty">No hay nodos conectados.</p>`;
  } else {
    const asl = s.sistema === "asl";
    // Encabezados (escritorio); en celular cada fila es una tarjeta y el grupo lleva su etiqueta
    const cab = `<div class="lnk-h" aria-hidden="true"><span></span><span>${LG("Nodo", "Node")}</span>
      ${asl ? `<span title="${LG("La categoría de tus favoritos en la que está el nodo", "The category of your favorites the node is in")}">${LG("Grupo de favoritos", "Favorites group")}</span>` : ""}
      <span class="r">${LG("Modo · dirección", "Mode · direction")}</span><span class="r">${LG("Conectado · IP", "Connected · IP")}</span></div>`;
    $("#sesList").innerHTML = cab + s.enlaces.map((e) => {
      const desc = [e.descripcion, e.ubicacion].filter(Boolean).join(" · ");
      const dir = e.direccion === "IN" ? "↘ Entrante" : e.direccion === "OUT" ? "↗ Saliente" : "";
      const disc = s.sistema === "asl" ? `<button class="btn sm danger-soft" data-disc="${esc(e.nodo)}" title="Desconectar">Desconectar</button>` : "";
      return `<div class="lnk ${e.modo === "monitor" ? "monitor" : ""} ${e.transmitiendo ? "keyed" : ""}">
        <div class="av">${ICON_NODE}</div>
        <div class="who"><b>${esc(e.indicativo || "Nodo " + e.nodo)}</b><span class="num">${esc(e.nodo)}</span>
          <small>${esc(desc || e.ip || "")}</small></div>
        ${s.sistema === "asl" ? `<div class="grp" data-grp="${esc(e.nodo)}" data-lbl="${LG("Grupo", "Group")}"></div>` : ""}
        <div class="tags">
          ${e.transmitiendo ? '<span class="chip ok talk">Hablando</span>' : ""}
          ${e.modo ? `<span class="chip ${e.modo === "monitor" ? "warn" : ""}">${esc(e.modo[0].toUpperCase() + e.modo.slice(1))}</span>` : ""}
          ${dir ? `<span class="chip">${dir}</span>` : ""}
          ${e.estado && e.estado !== "ESTABLISHED" ? `<span class="chip warn">${esc(e.estado)}</span>` : ""}
        </div>
        <div class="row gap"><div class="time">${e.segundos != null ? `<span data-secs="${e.segundos}">${fmtUp(e.segundos)}</span>` : ""}<small>${esc(e.ip || "")}</small></div>${disc}</div>
      </div>`;
    }).join("");
    marcarGrupos(s);
  }
  const red = s.red || [];
  $("#sesRedWrap").classList.toggle("hidden", !red.length);
  if (s.sistema === "irlp") {
    // status.irlp.net: quién más está en el mismo reflector (se ve abierto)
    if (red.length && !S.sesRedOpened) { $("#sesRedWrap").open = true; S.sesRedOpened = true; }
    $("#sesRedTitle").textContent = LG(`En ${s.activo} · ${red.length} ${red.length === 1 ? "nodo más" : "nodos más"}`,
      `On ${s.activo} · ${red.length} more node${red.length === 1 ? "" : "s"}`);
    $("#sesRed").innerHTML = red.map((r) => `<span class="nchip" title="${esc([r.descripcion, r.frecuencia, (window.HAMNA_LANG === "es" ? "conectado " : "connected ") + r.tiempo].filter(Boolean).join(" · "))}">
      <b>${esc(r.nodo)} ${esc(r.indicativo || "")}</b><small>${esc(r.ubicacion || r.descripcion || "—")}</small></span>`).join("") +
      `<p class="muted small" style="flex-basis:100%">Según status.irlp.net (se actualiza cada pocos minutos).</p>`;
    return;
  }
  $("#sesRedTitle").textContent = `Red completa · ${red.length} nodos más`;
  $("#sesRed").innerHTML = red.map((r) => `<span class="nchip" title="${esc([r.descripcion, r.ubicacion].filter(Boolean).join(" · "))}">
    <b>${esc(r.nodo)}</b><small>${esc(r.indicativo || "—")}</small></span>`).join("");
}
$("#sesNodo").onchange = (e) => { S.sesNodo = e.target.value; loadSesiones(); };
$("#btnSesReload").onclick = () => loadSesiones();
$("#sesList").onclick = async (e) => {
  const b = e.target.closest("[data-disc]"); if (!b) return;
  const n = b.dataset.disc;
  if (!(await confirmBox(`¿Desconectar el nodo ${n}? Dejará de oír y de mandar audio por este enlace.`, "Desconectar"))) return;
  try {
    await run(() => api("api/sesiones/desconectar", { method: "POST", json: { destino: n, nodo: S.ses.nodo } }), "Desconectando " + n);
    setTimeout(loadSesiones, 1500);
  } catch {}
};
/* ── Historial de conexiones: línea de tiempo (historial.py lo registra en el nodo) ──
   Cada conexión da hasta dos eventos: cuando se conectó y cuando se desconectó. */
const HIST_EVERY = 15000;
async function loadHist(force) {
  if (!force && S.histAt && Date.now() - S.histAt < HIST_EVERY) return;
  S.histAt = Date.now();
  try {
    const q = new URLSearchParams({ dias: $("#histDias").value });
    if (S.ses && S.ses.sistema === "asl" && S.ses.nodo) q.set("nodo", S.ses.nodo);
    S.hist = await api("api/sesiones/historial?" + q);
    renderHist();
  } catch (e) {
    $("#histList").innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
}
function renderHist() {
  const d = S.hist; if (!d) return;
  const filtro = $("#histFiltro").value;
  const ev = [];
  for (const c of d.conexiones) {
    if (filtro === "fallida" && c.estado !== "fallida") continue;
    if ((filtro === "IN" || filtro === "OUT") && c.direccion !== filtro) continue;
    if (c.estado === "fallida") ev.push({ t: c.hora_inicio, k: "bad", c });
    else {
      ev.push({ t: c.hora_inicio, k: "on", c });
      if (c.estado === "cerrada" && c.hora_fin) ev.push({ t: c.hora_fin, k: "off", c });
    }
  }
  ev.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : a.k === "off" ? -1 : 1));
  if (!ev.length) {
    $("#histList").innerHTML = `<p class="empty">${d.conexiones.length && filtro ? LG("Nada con este filtro.", "Nothing matches this filter.")
      : LG("Aún no hay conexiones registradas en este periodo. Se anotan desde que se instaló esta versión.", "No connections recorded in this period yet. They are logged since this version was installed.")}</p>`;
    return;
  }
  const hoy = d.ahora.slice(0, 10);
  const ayer = new Date(Date.parse(hoy + "T12:00:00") - 86400000).toISOString().slice(0, 10);
  const dia = (f) => {
    if (f === hoy) return LG("Hoy", "Today");
    if (f === ayer) return LG("Ayer", "Yesterday");
    const x = new Date(f + "T12:00:00");
    return isNaN(x) ? f : `${LG(DIAS[x.getDay()], DIAS_EN[x.getDay()])} ${pad2(x.getDate())}/${pad2(x.getMonth() + 1)}`;
  };
  const dirTxt = (x) => (x === "IN" ? LG("↘ Entrante", "↘ Incoming") : x === "OUT" ? LG("↗ Saliente", "↗ Outgoing") : "");
  const modoTxt = (m) => (m ? LG(m[0].toUpperCase() + m.slice(1), { transceptor: "Transceiver", monitor: "Monitor", "monitor local": "Local monitor" }[m] || m) : "");
  let html = "", ultDia = "";
  for (const e of ev) {
    const c = e.c, f = e.t.slice(0, 10);
    if (f !== ultDia) { ultDia = f; html += `<div class="hday">${esc(dia(f))}</div>`; }
    // Un nodo AllStar con número se puede tocar: agregarlo a favoritos o conectarlo (histNodoMenu)
    const esNodo = /^\d{3,7}$/.test(c.remoto || "") && S.ses && S.ses.sistema === "asl";
    const esFav = esNodo && (((S.aslFavs || {})[S.ses.nodo]) || []).some((f) => f.nodo === c.remoto);
    const nom = `<b>${esc(c.remoto)}</b>${c.indicativo ? ` <span class="hcall">${esc(c.indicativo)}</span>` : ""}${esFav ? " ⭐" : ""}`;
    const quien = esNodo ? `<button type="button" class="hlink" data-hnodo="${esc(c.remoto)}" title="${esc(LG("Agregar a favoritos o conectar", "Add to favorites or connect"))}">${nom}</button>` : nom;
    const lugar = [c.descripcion, c.ubicacion].filter(Boolean).join(" · ");
    let tit, meta = [], extra = "";
    if (e.k === "bad") {
      tit = LG("No se pudo conectar", "Connection failed");
      meta = [dirTxt(c.direccion), c.ip && "IP " + c.ip,
        c.nota === "no respondió" ? LG("el nodo no respondió", "the node did not answer") : LG("no terminó de conectar", "did not finish connecting"),
        c.origen && LG("pedido desde ", "requested from ") + c.origen];
    } else if (e.k === "on") {
      tit = LG("Conectado", "Connected");
      meta = [dirTxt(c.direccion), modoTxt(c.modo), c.ip && "IP " + c.ip, c.origen && LG("desde ", "from ") + c.origen];
      if (c.estado === "activa") extra = `<span class="chip ok">${LG("Sigue conectado", "Still connected")} · <span data-hsecs="${c.duracion}">${fmtUp(c.duracion)}</span></span>`;
      else extra = `<span class="chip">${LG("Duró", "Lasted")} ${fmtUp(c.duracion)}</span>`;
    } else {
      tit = LG("Desconectado", "Disconnected");
      meta = [`${LG("estuvo conectado", "was connected for")} ${fmtUp(c.duracion)} (${c.hora_inicio.slice(11, 16)} → ${c.hora_fin.slice(11, 16)})`,
        c.cerro && LG("pedido desde ", "requested from ") + c.cerro,
        c.nota === "reconectó" && LG("se cayó y volvió a conectar", "dropped and reconnected"),
        c.aprox && LG("hora aproximada: ASLSCAN estaba detenido", "approximate time: ASLSCAN was stopped")];
    }
    html += `<div class="hev ${e.k}">
      <time>${esc(e.t.slice(11, 19))}</time><span class="hdot"></span>
      <div class="hbody"><div class="htit">${tit} · ${quien}${lugar ? ` <small>${esc(lugar)}</small>` : ""}</div>
        <div class="hmeta">${meta.filter(Boolean).map(esc).join(" · ")}</div></div>
      <div class="hext">${extra}</div></div>`;
  }
  $("#histList").innerHTML = html;
  S.histShown = Date.now();
}
setInterval(() => {
  if (!S.hist || document.hidden || S.tab !== "conexiones") return;
  const add = Math.floor((Date.now() - S.histShown) / 1000);
  $$("#histList [data-hsecs]").forEach((el) => (el.textContent = fmtUp(+el.dataset.hsecs + add)));
}, 1000);
/* Historial: tocar el nodo o el indicativo → agregarlo a favoritos (o quitarlo) y conectarlo */
$("#histList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-hnodo]"); if (b) histNodoMenu(b.dataset.hnodo);
});
function histNodoMenu(n) {
  const c = ((S.hist || {}).conexiones || []).find((x) => x.remoto === n) || {};
  const info = { nodo: n, indicativo: c.indicativo || "", descripcion: c.descripcion || "", ubicacion: c.ubicacion || "" };
  const fav = (((S.aslFavs || {})[S.ses && S.ses.nodo]) || []).find((f) => f.nodo === n);
  const admin = isAdmin(), op = admin || (S.me && S.me.rol === "operador");
  const conectado = ((S.ses && S.ses.enlaces) || []).some((x) => x.nodo === n);
  const sel = $("#sesConnect") && $("#sesConnect").modo;
  const modoTxt = sel ? sel.options[sel.selectedIndex].text.toLowerCase() : "";
  const lugar = [info.descripcion, info.ubicacion].filter(Boolean).join(" · ");
  openModal(LG("Nodo ", "Node ") + n, `<div translate="no">
    <p style="margin-top:0"><b>${esc(n)}</b>${info.indicativo ? ` <span class="hcall">${esc(info.indicativo)}</span>` : ""}${lugar ? `<br><small class="muted">${esc(lugar)}</small>` : ""}</p>
    ${conectado ? `<p class="muted">● ${LG("Conectado ahora", "Connected now")}</p>` : ""}
    <div class="hm-acc">
      ${admin ? (fav ? `<button type="button" class="btn" data-hm="quitar">⭐ ${LG("En favoritos", "In favorites")} (${esc(fav.categoria || FAV_GENERAL)}) · ${LG("quitar", "remove")}</button>`
        : `<button type="button" class="btn primary" data-hm="fav">☆ ${LG("Agregar a favoritos", "Add to favorites")}</button>`) : ""}
      ${op && !conectado ? `<button type="button" class="btn" data-hm="con">🔗 ${LG("Conectar como", "Connect as")} ${esc(modoTxt)}</button>` : ""}
    </div>
    ${!admin ? `<p class="muted" style="font-size:.84rem">${LG("Solo el administrador agrega o quita favoritos.", "Only the administrator adds or removes favorites.")}</p>` : ""}
    <div class="modal-actions"><button type="button" class="btn" id="hmNo">${LG("Cerrar", "Close")}</button></div></div>`);
  $("#hmNo").onclick = closeModal;
  $("#modalBody").onclick = async (e) => {
    const b = e.target.closest("[data-hm]"); if (!b) return;
    $("#modalBody").onclick = null;
    closeModal();
    if (b.dataset.hm === "con") {
      try {
        await run(() => api("api/sesiones/conectar", { method: "POST", json: { destino: n, modo: sel ? sel.value : "transceptor", nodo: S.ses.nodo } }), LG("Conectando ", "Connecting ") + n);
        setTimeout(loadSesiones, 2500);
      } catch {}
      return;
    }
    const tmp = document.createElement("button");
    tmp.dataset.busfav = n;
    if (b.dataset.hm === "quitar") tmp.dataset.quitar = "1";
    busFavorito(tmp, info);
  };
}
$("#histDias").onchange = () => loadHist(true);
$("#histFiltro").onchange = () => renderHist();
$("#sesConnect").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, n = f.destino.value.trim();
  const b = $("button", f); busy(b, true, "Conectando…");
  try {
    await run(() => api("api/sesiones/conectar", { method: "POST", json: { destino: n, modo: f.modo.value, nodo: S.ses && S.ses.nodo } }), "Conectando " + n);
    f.destino.value = "";
    setTimeout(loadSesiones, 2500);
  } catch {} finally { busy(b, false); }
};

// Favoritos como mini tarjetas: el número grande a la izquierda y la descripción abajo.
// Con más de una categoría, arriba van pestañas (Todos + una por categoría); la elegida se recuerda.
const FAV_TODOS = "__todos__";
const FAV_COLORES = 6;                  // --g0 … --g5 en app.css
const catNom = (c) => (c === "Generales" ? LG("Generales", "General") : c);
/* [[categoría, favoritos]] en orden, sin categorías vacías; los sin categoría van en «Generales» */
function favGrupos(favs, cats) {
  const grupos = (cats || []).map((c) => [c, favs.filter((f) => f.categoria === c)]).filter(([, fs]) => fs.length);
  const sueltos = favs.filter((f) => !(cats || []).includes(f.categoria));
  if (sueltos.length) grupos.push(["Generales", sueltos]);
  return grupos;
}
/* Columna «Grupo» de los enlaces directos: la categoría de favoritos de cada nodo conectado */
function marcarGrupos(s) {
  if (!s || s.sistema !== "asl") return;
  const favs = (S.aslFavs || {})[s.nodo];
  if (!favs) return;
  const grupos = favGrupos(favs, (S.aslCats || {})[s.nodo] || []), de = {};
  grupos.forEach(([c, fs], i) => fs.forEach((f) => { de[f.nodo] = [c, i]; }));
  $$("#sesList [data-grp]").forEach((el) => {
    const g = de[el.dataset.grp];
    const html = !g ? `<span class="grp-none" title="${LG("No está en tus favoritos", "Not in your favorites")}">—</span>`
      : grupos.length < 2 ? `<span class="grp-chip" title="${LG("Está en tus favoritos", "It's in your favorites")}">⭐ ${LG("Favorito", "Favorite")}</span>`
      : `<span class="grp-chip" style="--gc:var(--g${g[1] % FAV_COLORES})" title="${LG("Grupo de favoritos", "Favorites group")}" translate="no"><i class="gdot"></i>${esc(catNom(g[0]))}</span>`;
    if (el.innerHTML !== html) el.innerHTML = html;
  });
}        // valor de la pestaña «Todos» (no choca con un nombre real)
function favTab(tipo, cats) {
  S.favTab = S.favTab || {};
  if (S.favTab[tipo] === undefined) { try { S.favTab[tipo] = localStorage.getItem("aslscan.favtab." + tipo) || FAV_TODOS; } catch { S.favTab[tipo] = FAV_TODOS; } }
  return cats.includes(S.favTab[tipo]) ? S.favTab[tipo] : FAV_TODOS;
}
function favCards(favs, conectado, attr, titulo, editar, estado, cats) {
  const head = `<div class="fav-head"><span class="lbl">${titulo}</span>${editar && isAdmin() ? `<button type="button" class="btn sm ghost ro" data-favedit="${editar}">✏️ Editar</button>` : ""}</div>`;
  if (!favs.length) return head + `<p class="muted fav-empty">Todavía no hay favoritos.${editar && isAdmin() ? " Agrégalos con ✏️ Editar." : ""}</p>`;
  const tarjeta = (f) => {
    const on = conectado(f.nodo);
    return `<button type="button" class="favc ${on ? "on" : ""}" ${attr}="${esc(f.nodo)}" title="${on ? "Conectado" : "Conectar a " + esc(f.nodo)}">
      <span class="n"><span>${esc(f.nodo)}</span>${on ? '<span class="st">● Conectado</span>' : (estado && estado(f.nodo)) || '<span class="st">⭐</span>'}</span>
      <small>${esc(f.nombre || "Sin descripción")}</small></button>`;
  };
  const grupos = favGrupos(favs, cats);
  if (grupos.length < 2) return head + `<div class="fav-grid">${favs.map(tarjeta).join("")}</div>`;
  const tab = favTab(editar, grupos.map(([c]) => c));
  // Cada categoría con su color (por su lugar en la lista: no cambia al elegir otra pestaña)
  const color = (c) => "--gc:var(--g" + (grupos.findIndex(([x]) => x === c) % FAV_COLORES) + ")";
  const tabs = `<div class="fav-tabs" role="tablist" translate="no">` +
    [[FAV_TODOS, LG("Todos", "All"), favs.length]].concat(grupos.map(([c, fs]) => [c, catNom(c), fs.length])).map(([k, txt, n]) =>
      `<button type="button" role="tab" class="fav-tab ${k === tab ? "active" : ""}" aria-selected="${k === tab}" data-favtab="${editar}" data-cat="${esc(k)}"${k === FAV_TODOS ? "" : ` style="${color(k)}"`}>${k === FAV_TODOS ? "" : '<i class="gdot"></i>'}${esc(txt)}<span class="cnt">${n}</span></button>`).join("") + `</div>`;
  const conectados = (fs) => fs.filter((f) => conectado(f.nodo)).length;
  const grupo = ([c, fs]) => `<section class="fav-cat" style="${color(c)}"><div class="fav-cat-h" translate="no"><i class="gdot"></i><b>${esc(catNom(c))}</b>
      <span class="cnt">${fs.length}</span>${conectados(fs) ? `<span class="fav-cat-on">● ${conectados(fs)} ${LG("conectado" + (conectados(fs) > 1 ? "s" : ""), "connected")}</span>` : ""}</div>
      <div class="fav-grid">${fs.map(tarjeta).join("")}</div></section>`;
  const cuerpo = tab === FAV_TODOS ? grupos.map(grupo).join("") : grupo(grupos.find(([c]) => c === tab));
  return head + tabs + cuerpo;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-favtab]"); if (!b) return;
  const tipo = b.dataset.favtab;
  S.favTab = S.favTab || {}; S.favTab[tipo] = b.dataset.cat;
  try { localStorage.setItem("aslscan.favtab." + tipo, b.dataset.cat); } catch {}
  if (tipo === "asl" && S.ses) renderAslFavs(S.ses); else if (S.ses) renderIrlpCtl(S.ses);
});

/* ── Control del nodo IRLP (lo que hacía IRLPvCON) ─────────────────────────── */
async function irlpInfo(force) {
  if (!S.irlp || force) { try { S.irlp = await api("api/irlp"); } catch { S.irlp = { favoritos: [] }; } }
  return S.irlp;
}
const irlpEn = (activo, nodo) => { const d = String(activo || "").replace(/\D/g, ""); return !!d && d.slice(-4) === nodo.slice(-4); };
function setHtml(el, html) { if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; } }
async function renderIrlpCtl(s) {
  const info = await irlpInfo();
  $("#irlpEnd").classList.toggle("hidden", !s.activo);
  const favs = info.favoritos || [];
  setHtml($("#irlpFavs"), favCards(favs, (n) => irlpEn(s.activo, n), "data-irlpfav", "Favoritos", "irlp", null, info.categorias || []));
  const hab = s.habilitado !== false;
  const aux = info.aux ? [1, 2, 3].map((n) => `<span class="grp"><span class="lbl">AUX${n}</span>
      <button type="button" class="btn sm" data-irlpaux="${n}on">Encender</button><button type="button" class="btn sm" data-irlpaux="${n}off">Apagar</button></span>`).join("") : "";
  setHtml($("#irlpRow"), `
    <span class="grp"><span class="chip ${hab ? "ok" : "warn"}">${hab ? "✅ Habilitado" : "⛔ Deshabilitado"}</span>
      <button type="button" class="btn sm ${hab ? "danger-soft" : "primary"}" data-irlpacc="${hab ? "deshabilitar" : "habilitar"}">${hab ? "Deshabilitar" : "Habilitar"}</button></span>
    <span class="grp" title="IRLP se desconecta solo tras un rato sin actividad"><span class="lbl">Desconexión por inactividad</span>
      <span class="chip ${s.timeout ? "ok" : ""}">${s.timeout ? "Activada" : "Desactivada"}</span>
      <button type="button" class="btn sm" data-irlptout="${s.timeout ? "off" : "on"}">${s.timeout ? "Desactivar" : "Activar"}</button></span>${aux}`);
}
async function irlpHacer(accion, valor, msg) {
  await run(() => api("api/irlp/" + accion, { method: "POST", json: { valor } }), msg);
  setTimeout(loadSesiones, 1200);
}
async function irlpConectar(n) {
  await run(() => api("api/sesiones/conectar", { method: "POST", json: { destino: n } }), "Conectando a " + n);
  setTimeout(loadSesiones, 3000);
}
$("#irlpConnect").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, n = f.destino.value.trim(), b = $("button[type=submit]", f);
  const s = S.ses || {};
  if (s.activo && !(await confirmBox(`El nodo está conectado a ${s.activo}. ¿Conectar a ${n}?`, "Conectar", false))) return;
  busy(b, true, "Conectando…");
  try { await irlpConectar(n); f.destino.value = ""; } catch {} finally { busy(b, false); }
};
$("#irlpEnd").onclick = async () => {
  const s = S.ses || {};
  if (!(await confirmBox(`¿Desconectar de ${s.activo || "IRLP"}?`, "Desconectar"))) return;
  try {
    await run(() => api("api/sesiones/desconectar", { method: "POST", json: {} }), "Desconectando");
    setTimeout(loadSesiones, 2000);
  } catch {}
};
$("#irlpDtmf").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, c = f.codigo.value.trim().toUpperCase();
  if (!(await confirmBox(`¿Ejecutar el código DTMF ${c}? IRLP lo toma como si llegara por el radio.`, "Ejecutar", false))) return;
  try { await irlpHacer("dtmf", c, "Código " + c + " enviado"); f.codigo.value = ""; } catch {}
};
$("#irlpCtl").addEventListener("click", async (e) => {
  const fav = e.target.closest("[data-irlpfav]"), acc = e.target.closest("[data-irlpacc]");
  const tout = e.target.closest("[data-irlptout]"), aux = e.target.closest("[data-irlpaux]");
  try {
    if (fav) {
      const n = fav.dataset.irlpfav, s = S.ses || {};
      if (irlpEn(s.activo, n)) return toast(LG("Ya está conectado a ", "Already connected to ") + n);
      if (!(await confirmBox(s.activo ? `El nodo está conectado a ${s.activo}. ¿Conectar a ${n}?` : `¿Conectar a ${n}?`, "Conectar", false))) return;
      await irlpConectar(n);
    } else if (acc) {
      const a = acc.dataset.irlpacc;
      if (a === "deshabilitar" && !(await confirmBox("¿Deshabilitar el nodo? IRLP deja de aceptar conexiones y códigos DTMF del radio hasta que lo habilites.", "Deshabilitar"))) return;
      await irlpHacer(a, "", a === "habilitar" ? "Nodo habilitado" : "Nodo deshabilitado");
    } else if (tout) {
      const on = tout.dataset.irlptout === "on";
      await irlpHacer("timeout", tout.dataset.irlptout, on ? "Desconexión por inactividad activada" : "Desconexión por inactividad desactivada");
    } else if (aux) {
      const v = aux.dataset.irlpaux;
      await irlpHacer("aux", v, "AUX" + v[0] + (v.endsWith("on") ? " encendida" : " apagada"));
    }
  } catch {}
});
/* Editor de favoritos por categorías: una sección por categoría (nombre editable, ↑↓ para
   moverla, 🗑 para borrarla); en cada una sus nodos con el nombre editable, ↑↓ y arrastre
   (también entre categorías) y un selector para cambiarlo de categoría. Abajo se agrega
   (en ASL buscando en el directorio) a la categoría elegida. Nada se guarda hasta Guardar. */
const FAV_MAX = 120, FAV_MAX_CATS = 30, FAV_GENERAL = "Generales";
function favEditor(tipo) {
  const asl = tipo === "asl";
  const src = asl ? ((S.aslFavs || {})[S.ses.nodo] || []) : ((S.irlp && S.irlp.favoritos) || []);
  const C = ((asl ? (S.aslCats || {})[S.ses.nodo] : S.irlp && S.irlp.categorias) || []).slice();
  const L = src.map((f) => ({ nodo: f.nodo, nombre: f.nombre || "", categoria: f.categoria || FAV_GENERAL }));
  L.forEach((f) => { if (!C.includes(f.categoria)) C.push(f.categoria); });
  if (!C.length) C.push(FAV_GENERAL);
  const numOk = asl ? /^\d{3,7}$/ : /^\d{4,6}$/;
  let catAdd = C[0];
  openModal(asl ? LG("Favoritos de ASL", "ASL favorites") : LG("Favoritos de IRLP", "IRLP favorites"), `<form id="favForm" autocomplete="off">
    <p class="muted fe-help">${LG("Cada categoría es una pestaña en el Dashboard y un botón en el bot. Cambia los nombres ahí mismo, arrastra ⠿ (o usa ↑ ↓) para ordenar, y el selector o el arrastre para pasar un nodo a otra categoría.", "Each category is a tab in the Dashboard and a button in the bot. Edit names in place, drag ⠿ (or use ↑ ↓) to reorder, and use the selector or drag to move a node to another category.")}</p>
    <div class="fe-list" id="feList" translate="no"></div>
    <div class="fe-catbar"><button type="button" class="btn sm" id="feNewCat">＋ ${LG("Nueva categoría", "New category")}</button></div>
    <div class="fe-add">
      <div class="fe-add-row">
        <input id="feQ" placeholder="${asl ? LG("Agregar: indicativo, nodo o lugar…", "Add: callsign, node or place…") : LG("Nodo o reflector", "Node or reflector")}" maxlength="40" spellcheck="false" ${asl ? "" : 'inputmode="numeric"'}>
        ${asl ? "" : `<input id="feNom" placeholder="${LG("Descripción", "Description")}" maxlength="40">`}
        <label class="fe-en">${LG("en", "in")} <select id="feCatAdd" translate="no"></select></label>
        ${asl ? "" : `<button type="button" class="btn" id="feAddIrlp">＋ ${LG("Agregar", "Add")}</button>`}
      </div>
      <div class="fe-res" id="feRes" translate="no"></div>
    </div>
    <div class="modal-actions"><button type="button" class="btn" id="favNo">${LG("Cancelar", "Cancel")}</button><button class="btn primary">${LG("Guardar", "Save")}</button></div></form>`);
  const list = $("#feList"), res = $("#feRes");
  let feRes = [], feSeq = 0, feT = 0;
  const nombreDe = (r) => [r.indicativo, r.descripcion, r.ubicacion].filter(Boolean).join(" · ").slice(0, asl ? 60 : 40);
  const opciones = (sel) => C.map((c) => `<option value="${esc(c)}" ${c === sel ? "selected" : ""}>${esc(c)}</option>`).join("");

  function pintar(foco) {
    if (!C.includes(catAdd)) catAdd = C[0];
    list.innerHTML = C.map((c, ci) => {
      const filas = L.map((f, i) => [f, i]).filter(([f]) => f.categoria === c);
      const borrable = C.length > 1;
      return `<section class="fe-cat" data-ci="${ci}">
        <div class="fe-cat-h" data-ci="${ci}">
          <span class="fe-cat-ic">📁</span>
          <input class="fe-catnom" data-ci="${ci}" value="${esc(c)}" maxlength="40" aria-label="${LG("Nombre de la categoría", "Category name")}">
          <span class="muted fe-cnt">${filas.length}</span>
          <span class="fe-btns">
            <button type="button" class="btn sm ghost" data-fec="up" data-ci="${ci}" ${ci === 0 ? "disabled" : ""} title="${LG("Subir la categoría", "Move category up")}">↑</button>
            <button type="button" class="btn sm ghost" data-fec="down" data-ci="${ci}" ${ci === C.length - 1 ? "disabled" : ""} title="${LG("Bajar la categoría", "Move category down")}">↓</button>
            <button type="button" class="btn sm ghost fe-del" data-fec="del" data-ci="${ci}" ${borrable ? "" : "disabled"} title="${borrable ? LG("Borrar la categoría (sus nodos pasan a otra)", "Delete the category (its nodes move to another one)") : LG("Tiene que quedar al menos una categoría", "At least one category must remain")}">🗑</button>
          </span>
        </div>
        ${filas.length ? filas.map(([f, i], k) => `<div class="fe-row" draggable="true" data-i="${i}">
          <span class="fe-grip" title="${LG("Arrastra para moverlo (también a otra categoría)", "Drag to move it (also to another category)")}">⠿</span>
          <b class="fe-n">${esc(f.nodo)}</b>
          <input class="fe-nom" data-i="${i}" value="${esc(f.nombre)}" maxlength="${asl ? 60 : 40}" placeholder="${LG("Sin descripción", "No description")}">
          ${C.length > 1 ? `<select class="fe-catsel" data-i="${i}" title="${LG("Categoría", "Category")}">${opciones(f.categoria)}</select>` : ""}
          <span class="fe-btns">
            <button type="button" class="btn sm ghost" data-fe="up" data-i="${i}" ${k === 0 ? "disabled" : ""} title="${LG("Subir", "Move up")}">↑</button>
            <button type="button" class="btn sm ghost" data-fe="down" data-i="${i}" ${k === filas.length - 1 ? "disabled" : ""} title="${LG("Bajar", "Move down")}">↓</button>
            <button type="button" class="btn sm ghost fe-del" data-fe="del" data-i="${i}" title="${LG("Quitar", "Remove")}">🗑</button>
          </span></div>`).join("")
        : `<p class="muted fe-vacia" data-ci="${ci}">${LG("Vacía: agrega nodos abajo o arrástralos aquí.", "Empty: add nodes below or drag them here.")}</p>`}
      </section>`;
    }).join("");
    $("#feCatAdd").innerHTML = opciones(catAdd);
    if (asl) pintarRes();
    if (foco) { const el = $(foco, list); if (el) { el.focus(); if (el.select) el.select(); if (el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); } }
  }
  function pintarRes() {
    const q = $("#feQ").value.trim(), ya = new Map(L.map((f) => [f.nodo, f.categoria]));
    let filas = feRes.slice(0, 8).map((r) => `<div class="fe-hit"><b>${esc(r.nodo)}</b><span>${esc(nombreDe(r))}</span>${ya.has(r.nodo)
      ? `<span class="muted fe-ya">⭐ ${esc(ya.get(r.nodo))}</span>`
      : `<button type="button" class="btn sm" data-feadd="${esc(r.nodo)}">＋ ${LG("Agregar", "Add")}</button>`}</div>`).join("");
    if (numOk.test(q) && !feRes.some((r) => r.nodo === q) && !ya.has(q))
      filas += `<div class="fe-hit"><b>${esc(q)}</b><span class="muted">${LG("No está en el directorio (EchoLink, privado o nuevo)", "Not in the directory (EchoLink, private or new)")}</span><button type="button" class="btn sm" data-feadd="${esc(q)}">＋ ${LG("Agregar", "Add")}</button></div>`;
    if (feRes.length > 8) filas += `<p class="muted fe-mas">${LG(`y ${feRes.length - 8} más; escribe más para afinar.`, `and ${feRes.length - 8} more; type more to narrow it down.`)}</p>`;
    res.innerHTML = filas;
  }
  // Índices (en L) de los nodos de una categoría, en orden
  const deCat = (c) => L.map((f, i) => (f.categoria === c ? i : -1)).filter((i) => i >= 0);
  // Pone el nodo i justo antes del nodo j (o al final de la categoría c si j < 0)
  function colocar(i, j, c) {
    const x = L[i], ref = j >= 0 ? L[j] : null;
    L.splice(i, 1);
    x.categoria = c;
    if (ref && ref !== x) L.splice(L.indexOf(ref), 0, x);
    else { const idx = deCat(c); L.splice(idx.length ? idx[idx.length - 1] + 1 : L.length, 0, x); }
  }
  list.oninput = (e) => {
    const t = e.target;
    if (t.classList.contains("fe-nom")) L[+t.dataset.i].nombre = t.value;
  };
  list.onchange = (e) => {
    const t = e.target;
    if (t.classList.contains("fe-catsel")) { const i = +t.dataset.i; colocar(i, -1, t.value); pintar(); }
    else if (t.classList.contains("fe-catnom")) {
      const ci = +t.dataset.ci, viejo = C[ci], nuevo = t.value.replace(/\s+/g, " ").trim().slice(0, 40);
      if (!nuevo) { toast(LG("La categoría necesita un nombre.", "The category needs a name."), true); t.value = viejo; return; }
      if (nuevo !== viejo && C.some((c, k) => k !== ci && c.toLowerCase() === nuevo.toLowerCase())) { toast(LG(`Ya hay una categoría «${nuevo}».`, `There's already a category “${nuevo}”.`), true); t.value = viejo; return; }
      C[ci] = nuevo; L.forEach((f) => { if (f.categoria === viejo) f.categoria = nuevo; });
      if (catAdd === viejo) catAdd = nuevo;
      pintar();
    }
  };
  list.onclick = (e) => {
    const b = e.target.closest("[data-fe],[data-fec]"); if (!b) return;
    if (b.dataset.fec) {
      const ci = +b.dataset.ci, c = C[ci];
      if (b.dataset.fec === "up" || b.dataset.fec === "down") {
        const cj = ci + (b.dataset.fec === "up" ? -1 : 1); if (cj < 0 || cj >= C.length) return;
        [C[ci], C[cj]] = [C[cj], C[ci]]; return pintar();
      }
      if (C.length < 2) return;
      const destino = c !== FAV_GENERAL && C.includes(FAV_GENERAL) ? FAV_GENERAL : (c !== FAV_GENERAL ? FAV_GENERAL : C.find((x) => x !== c));
      const n = deCat(c).length;
      C.splice(ci, 1);
      if (n) { if (!C.includes(destino)) C.push(destino); L.forEach((f) => { if (f.categoria === c) f.categoria = destino; }); }
      if (n) toast(LG(`${n === 1 ? "Su nodo pasó" : `Sus ${n} nodos pasaron`} a «${destino}».`, `${n === 1 ? "Its node moved" : `Its ${n} nodes moved`} to “${destino}”.`));
      return pintar();
    }
    const i = +b.dataset.i, c = L[i].categoria, idx = deCat(c), k = idx.indexOf(i);
    if (b.dataset.fe === "up" && k > 0) { [L[idx[k - 1]], L[i]] = [L[i], L[idx[k - 1]]]; pintar(); }
    else if (b.dataset.fe === "down" && k < idx.length - 1) { [L[idx[k + 1]], L[i]] = [L[i], L[idx[k + 1]]]; pintar(); }
    else if (b.dataset.fe === "del") { L.splice(i, 1); pintar(); }
  };
  // Arrastrar y soltar (computadora); en el celular quedan ↑ ↓ y el selector de categoría
  let desde = -1;
  const limpiar = () => $$(".over", list).forEach((x) => x.classList.remove("over"));
  list.ondragstart = (e) => {
    const r = e.target.closest && e.target.closest(".fe-row");
    if (!r || e.target.closest("input,select")) { e.preventDefault(); return; }
    desde = +r.dataset.i; r.classList.add("drag"); e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", String(desde)); } catch {}
  };
  list.ondragover = (e) => {
    if (desde < 0) return; e.preventDefault();
    const t = e.target.closest(".fe-row, .fe-cat-h, .fe-vacia"); limpiar(); if (t) t.classList.add("over");
  };
  list.ondrop = (e) => {
    e.preventDefault(); limpiar();
    if (desde < 0) return;
    const r = e.target.closest(".fe-row"), h = e.target.closest(".fe-cat-h, .fe-vacia, .fe-cat");
    if (r) { const j = +r.dataset.i; if (j !== desde) colocar(desde, j, L[j].categoria); }
    else if (h) colocar(desde, -1, C[+h.dataset.ci]);
    desde = -1; pintar();
  };
  list.ondragend = () => { desde = -1; limpiar(); $$(".fe-row", list).forEach((x) => x.classList.remove("drag")); };
  list.onkeydown = (e) => { if (e.key === "Enter" && e.target.closest(".fe-nom, .fe-catnom")) { e.preventDefault(); e.target.blur(); } };

  $("#feNewCat").onclick = () => {
    if (C.length >= FAV_MAX_CATS) return toast(LG(`Máximo ${FAV_MAX_CATS} categorías.`, `${FAV_MAX_CATS} categories at most.`), true);
    let base = LG("Nueva categoría", "New category"), nom = base, k = 2;
    while (C.some((c) => c.toLowerCase() === nom.toLowerCase())) nom = base + " " + k++;
    C.push(nom); catAdd = nom;
    pintar(`.fe-catnom[data-ci="${C.length - 1}"]`);
  };
  $("#feCatAdd").onchange = (e) => { catAdd = e.target.value; };

  const agregar = (nodo, nombre) => {
    nodo = String(nodo).trim();
    if (!numOk.test(nodo)) { toast(asl ? LG("El número de nodo debe tener de 3 a 7 dígitos.", "The node number must have 3 to 7 digits.") : LG("El nodo o reflector debe tener de 4 a 6 dígitos.", "The node or reflector must have 4 to 6 digits."), true); return false; }
    const ya = L.find((f) => f.nodo === nodo);
    if (ya) { toast(LG(`El nodo ${nodo} ya está en «${ya.categoria}».`, `Node ${nodo} is already in “${ya.categoria}”.`), true); return false; }
    if (L.length >= FAV_MAX) { toast(LG(`Máximo ${FAV_MAX} favoritos.`, `${FAV_MAX} favorites at most.`), true); return false; }
    const c = C.includes(catAdd) ? catAdd : C[0];
    const idx = deCat(c);
    L.splice(idx.length ? idx[idx.length - 1] + 1 : L.length, 0, { nodo, nombre: String(nombre || "").slice(0, asl ? 60 : 40), categoria: c });
    pintar(`.fe-nom[data-i="${L.findIndex((f) => f.nodo === nodo)}"]`);
    return true;
  };

  if (asl) {
    $("#feQ").oninput = () => {
      clearTimeout(feT);
      feT = setTimeout(async () => {
        const q = $("#feQ").value.trim(), seq = ++feSeq;
        if (q.length < (/^\d+$/.test(q) ? 3 : 2)) { feRes = []; pintarRes(); return; }
        try { const r = await api("api/sesiones/buscar?q=" + encodeURIComponent(q)); if (seq === feSeq) { feRes = r.resultados || []; pintarRes(); } } catch {}
      }, 300);
    };
    res.onclick = (e) => {
      const b = e.target.closest("[data-feadd]"); if (!b) return;
      const n = b.dataset.feadd, r = feRes.find((x) => x.nodo === n);
      if (agregar(n, r ? nombreDe(r) : "")) $("#feQ").focus();
    };
  } else {
    const add = () => { if (agregar($("#feQ").value, $("#feNom").value.trim())) { $("#feQ").value = ""; $("#feNom").value = ""; $("#feQ").focus(); } };
    $("#feAddIrlp").onclick = add;
    $("#feNom").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } };
  }
  $("#feQ").onkeydown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (asl) { const b = $("[data-feadd]", res); if (b) b.click(); } else $("#feNom").focus();
  };
  pintar();
  $("#favNo").onclick = closeModal;
  $("#favForm").onsubmit = async (e) => {
    e.preventDefault();
    if (document.activeElement && document.activeElement.classList.contains("fe-catnom")) document.activeElement.blur();
    const lista = L.map((f) => ({ nodo: f.nodo, nombre: f.nombre.trim(), categoria: f.categoria }));
    try {
      const r = await run(() => api(asl ? "api/sesiones/favoritos" : "api/irlp/favoritos", { method: "PUT", json: { favoritos: lista, categorias: C } }), LG("Favoritos guardados", "Favorites saved"));
      if (asl) { S.aslFavs = { [S.ses.nodo]: r.favoritos }; S.aslCats = { [S.ses.nodo]: r.categorias }; }
      else { S.irlp.favoritos = r.favoritos; S.irlp.categorias = r.categorias; }
      closeModal();
      if (S.ses) renderSesiones();
      if (S.bus) renderBuscar();
    } catch {}
  };
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-favedit]"); if (b) favEditor(b.dataset.favedit); });
async function loadIrlpLog() {
  const pre = $("#irlpLog");
  try { const r = await api("api/irlp/bitacora?n=100"); pre.textContent = r.lineas.slice().reverse().join("\n") || "(vacía)"; }
  catch (e) { pre.textContent = e.message; }
}
$("#irlpLogWrap").addEventListener("toggle", (e) => { if (e.target.open) loadIrlpLog(); });
$("#irlpLogReload").onclick = loadIrlpLog;

/* Favoritos de ASL en el Dashboard: los mismos que ofrece el bot (la primera vez, los de AllScan) */
async function aslFavsLoad(nodo, force) {
  S.aslFavs = S.aslFavs || {}; S.aslCats = S.aslCats || {};
  if (!S.aslFavs[nodo] || force) {
    try {
      const r = await api("api/sesiones/favoritos?nodo=" + encodeURIComponent(nodo));
      S.aslFavs[nodo] = r.favoritos || []; S.aslCats[nodo] = r.categorias || [];
    } catch { S.aslFavs[nodo] = S.aslFavs[nodo] || []; S.aslCats[nodo] = S.aslCats[nodo] || []; }
  }
  return S.aslFavs[nodo];
}
async function renderAslFavs(s) {
  const box = $("#aslFavs");
  const favs = s.sistema === "asl" ? await aslFavsLoad(s.nodo) : [];
  box.classList.toggle("hidden", s.sistema !== "asl" || (!favs.length && !isAdmin()));
  const con = new Set((s.enlaces || []).map((e) => e.nodo));
  setHtml(box, favCards(favs, (n) => con.has(n), "data-aslfav", "Favoritos", "asl", presChip, (S.aslCats || {})[s.nodo] || []));
  marcarGrupos(s);
  presenciaCargar(favs.map((f) => f.nodo).filter((n) => !con.has(n) && n !== s.nodo));
  $("#sesAll").classList.toggle("hidden", !(s.enlaces || []).length);
}
$("#aslFavs").onclick = async (e) => {
  const b = e.target.closest("[data-aslfav]"); if (!b) return;
  const n = b.dataset.aslfav, sel = $("#sesConnect").modo, modo = sel.value;
  const modoTxt = sel.options[sel.selectedIndex].text.toLowerCase();
  const ya = (S.ses.enlaces || []).some((x) => x.nodo === n);
  if (!(await confirmBox(ya ? `El nodo ${n} ya está conectado. ¿Cambiarlo a ${modoTxt}?` : `¿Conectar el nodo ${n} como ${modoTxt}?`, "Conectar", false))) return;
  try {
    await run(() => api("api/sesiones/conectar", { method: "POST", json: { destino: n, modo, nodo: S.ses.nodo } }), "Conectando " + n);
    setTimeout(loadSesiones, 2500);
  } catch {}
};
/* Buscar nodos en el directorio de AllStar (astdb.txt del propio nodo) */
let busTimer = 0, busSeq = 0;
$("#busQ").oninput = () => { clearTimeout(busTimer); busTimer = setTimeout(buscarNodos, 350); };
$("#busForm").onsubmit = (e) => { e.preventDefault(); clearTimeout(busTimer); buscarNodos(); };
async function buscarNodos() {
  const q = $("#busQ").value.trim();
  const seq = ++busSeq;
  if (q.length < (/^\d+$/.test(q) ? 3 : 2)) {
    S.bus = null; $("#busList").innerHTML = "";
    $("#busInfo").textContent = q ? LG("Escribe al menos 2 letras o 3 dígitos.", "Type at least 2 letters or 3 digits.")
      : LG("Busca en el directorio de AllStar: el indicativo o el número de nodo por cómo empiezan; con 3 letras o más también por descripción o lugar.",
           "Searches the AllStar directory: callsign or node number by how they start; with 3 letters or more also by description or location.");
    return;
  }
  $("#busInfo").textContent = LG("Buscando…", "Searching…");
  try {
    const r = await api("api/sesiones/buscar?q=" + encodeURIComponent(q));
    if (seq !== busSeq) return;             // llegó tarde: ya se escribió otra cosa
    S.bus = { q, ...r };
    renderBuscar();
  } catch (e) {
    if (seq === busSeq) $("#busInfo").textContent = LG("No se pudo buscar: ", "Search failed: ") + (e.message || e);
  }
}
function renderBuscar() {
  const b = S.bus; if (!b) return;
  const info = $("#busInfo"), box = $("#busList");
  if (!b.directorio) {
    info.textContent = LG("Este nodo no tiene el directorio de AllStar (astdb.txt); no hay dónde buscar.", "This node has no AllStar directory (astdb.txt); nothing to search.");
    box.innerHTML = ""; return;
  }
  const n = b.resultados.length;
  info.textContent = !n ? LG(`Sin resultados para “${b.q}”.`, `No results for “${b.q}”.`)
    : b.total > n ? LG(`${b.total} nodos; se muestran los primeros ${n}. Escribe más para afinar.`, `${b.total} nodes; showing the first ${n}. Type more to narrow it down.`)
    : LG(`${n} ${n === 1 ? "nodo" : "nodos"}`, `${n} ${n === 1 ? "node" : "nodes"}`);
  const con = new Set(((S.ses && S.ses.enlaces) || []).map((e) => e.nodo));
  const local = S.ses && S.ses.nodo;
  const Q = b.q.toUpperCase();
  const hl = (txt, pref) => {        // resalta lo que coincide
    const t = String(txt || ""), i = pref ? (t.toUpperCase().startsWith(Q) ? 0 : -1) : t.toUpperCase().indexOf(Q);
    return i < 0 || Q.length < 1 ? esc(t) : esc(t.slice(0, i)) + "<mark>" + esc(t.slice(i, i + Q.length)) + "</mark>" + esc(t.slice(i + Q.length));
  };
  const txtHl = Q.length >= 3;
  setHtml(box, !n ? "" : `<div class="bus-rows" translate="no">` + b.resultados.map((r) => {
    const on = con.has(r.nodo), yo = r.nodo === local;
    return `<div class="bus-row ${on ? "on" : ""}">
      <span class="n">${hl(r.nodo, true)}</span>
      <span class="c">${hl(r.indicativo, true)}</span>
      <span class="d">${txtHl ? hl(r.descripcion) : esc(r.descripcion)}${r.ubicacion ? `<small>${txtHl ? hl(r.ubicacion) : esc(r.ubicacion)}</small>` : ""}</span>
      <span class="acc">${yo ? `<span class="st">${LG("Este nodo", "This node")}</span>`
        : `${on ? `<span class="st">● ${LG("Conectado", "Connected")}</span>` : presChip(r.nodo)}<button type="button" class="btn sm" data-buscon="${esc(r.nodo)}">${on ? LG("Cambiar modo", "Change mode") : LG("Conectar", "Connect")}</button>`}${favBtn(r)}</span>
    </div>`;
  }).join("") + `</div>`);
  presenciaCargar(b.resultados.map((r) => r.nodo).filter((n) => n !== local && !con.has(n)));
}

/* ¿En línea? responde (verde) / registrado pero no contesta (amarillo) / fuera (gris).
   El servidor lo averigua (DNS de AllStar + POKE de IAX) y lo guarda unos minutos. */
const PRES_TTL = 120000;
S.pres = S.pres || {}; var presPend = presPend || new Set(), presTimer = presTimer || 0;
function presChip(n) {
  const p = S.pres[n];
  if (!p || !p.estado) return p && p.cargando ? `<span class="pres wait" title="${LG("Revisando si está en línea…", "Checking whether it's online…")}">···</span>` : "";
  if (p.estado === "responde") return `<span class="pres ok" title="${LG(`Registrado en AllStar y responde (${p.ms} ms): se le puede conectar.`, `Registered with AllStar and answering (${p.ms} ms): it can be connected.`)}">● ${LG("En línea", "Online")}</span>`;
  if (p.estado === "registrado") return `<span class="pres warn" title="${LG("Está prendido y registrado en AllStar, pero no contesta conexiones de fuera (casi siempre falta reenviar el puerto UDP " + (p.puerto || 4569) + " en su router). Él sí puede conectarse a ti.", "It's on and registered with AllStar, but doesn't answer incoming connections (usually UDP port " + (p.puerto || 4569) + " isn't forwarded on its router). It can still connect to you.")}">● ${LG("Sin resp.", "No reply")}</span>`;
  return `<span class="pres off" title="${LG("No está registrado en AllStar: apagado o sin internet.", "Not registered with AllStar: off or without internet.")}">○ ${LG("Apagado", "Offline")}</span>`;
}
function presenciaCargar(nodos) {
  const ahora = Date.now();
  nodos.forEach((n) => {
    const p = S.pres[n];
    if (/^\d{4,7}$/.test(n) && (!p || (!p.cargando && ahora - p.t > PRES_TTL))) presPend.add(n);
  });
  if (presPend.size && !presTimer) presTimer = setTimeout(presenciaPedir, 150);
}
async function presenciaPedir() {
  presTimer = 0;
  const lote = [...presPend].slice(0, 200);
  lote.forEach((n) => { presPend.delete(n); S.pres[n] = { ...(S.pres[n] || {}), cargando: true }; });
  if (!lote.length) return;
  presPintar();
  let r = {};
  try { r = (await api("api/sesiones/presencia?nodos=" + lote.join(","))).estados || {}; } catch {}
  const t = Date.now();
  lote.forEach((n) => { S.pres[n] = { ...(r[n] || { estado: "" }), t, cargando: false }; });
  presPintar();
  if (presPend.size) presTimer = setTimeout(presenciaPedir, 50);
}
function presPintar() {
  if (S.bus && !$("#aslBuscar").classList.contains("hidden")) renderBuscar();
  if (S.ses && S.ses.sistema === "asl") renderAslFavs(S.ses);
}
/* ☆ Agregar a favoritos desde el buscador (solo admin: la lista es la misma del bot).
   Pregunta en qué categoría (o crea una nueva ahí mismo). */
function favBtn(r) {
  if (!isAdmin()) return "";
  const favs = ((S.aslFavs || {})[S.ses && S.ses.nodo]) || [];
  const ya = favs.find((f) => f.nodo === r.nodo);
  return ya ? `<button type="button" class="btn sm fav-on" data-busfav="${esc(r.nodo)}" data-quitar="1" title="${LG(`Está en favoritos (${ya.categoria || "Generales"}). Clic para quitarlo.`, `In favorites (${ya.categoria || "Generales"}). Click to remove it.`)}">⭐ ${LG("En favoritos", "In favorites")}</button>`
    : `<button type="button" class="btn sm" data-busfav="${esc(r.nodo)}" title="${LG("Agregarlo a los favoritos del Dashboard y del bot", "Add it to the Dashboard and bot favorites")}">☆ ${LG("Agregar a favoritos", "Add to favorites")}</button>`;
}
function elegirCategoria(n, cats) {
  return new Promise((ok) => {
    openModal(LG(`Agregar ${n} a favoritos`, `Add ${n} to favorites`), `<form id="ecForm" autocomplete="off">
      <p class="muted" style="margin-top:0">${LG("¿En qué categoría?", "Which category?")}</p>
      <div class="ec-cats" translate="no">${cats.map((c, i) => `<button type="button" class="btn ec-cat" data-ec="${i}">📁 ${esc(c)}</button>`).join("")}</div>
      <div class="ec-new"><input id="ecNueva" maxlength="40" placeholder="${LG("O una nueva, p. ej. Nodos XE", "Or a new one, e.g. XE nodes")}">
        <button class="btn primary" id="ecCrear">＋ ${LG("Crear y agregar", "Create and add")}</button></div>
      <div class="modal-actions"><button type="button" class="btn" id="ecNo">${LG("Cancelar", "Cancel")}</button></div></form>`);
    $("#ecNo").onclick = () => { closeModal(); ok(null); };
    $(".ec-cats").onclick = (e) => { const b = e.target.closest("[data-ec]"); if (b) { closeModal(); ok(cats[+b.dataset.ec]); } };
    $("#ecForm").onsubmit = (e) => {
      e.preventDefault();
      const v = $("#ecNueva").value.replace(/\s+/g, " ").trim().slice(0, 40);
      if (!v) return toast(LG("Escribe el nombre de la categoría nueva o elige una de arriba.", "Type the new category's name or pick one above."), true);
      closeModal(); ok(cats.find((c) => c.toLowerCase() === v.toLowerCase()) || v);
    };
    setTimeout(() => { const b = $(".ec-cat"); if (b) b.focus(); }, 40);
  });
}
async function busFavorito(b, info) {
  const n = b.dataset.busfav, quitar = !!b.dataset.quitar;
  const r = info || ((S.bus && S.bus.resultados) || []).find((x) => x.nodo === n) || { nodo: n };
  // Se lee la lista del servidor justo antes, por si alguien la cambió en otra pestaña o el bot
  let favs, cats;
  try { const d = await api("api/sesiones/favoritos?nodo=" + encodeURIComponent(S.ses.nodo)); favs = d.favoritos || []; cats = d.categorias || []; }
  catch { return; }
  const guardarLocal = (f, c) => {
    S.aslFavs = { [S.ses.nodo]: f }; S.aslCats = { [S.ses.nodo]: c };
    if (S.bus) renderBuscar();
    renderAslFavs(S.ses);
    if (S.hist) renderHist();                       // la ⭐ del historial
  };
  if (quitar) {
    if (!(await confirmBox(LG(`¿Quitar el nodo ${n} de favoritos?`, `Remove node ${n} from favorites?`), LG("Quitar", "Remove")))) return;
    favs = favs.filter((f) => f.nodo !== n);
  } else {
    if (favs.some((f) => f.nodo === n)) return guardarLocal(favs, cats);
    if (favs.length >= FAV_MAX) { toast(LG(`Ya hay ${FAV_MAX} favoritos, que es el máximo. Quita alguno con ✏️ Editar.`, `There are already ${FAV_MAX} favorites (the maximum). Remove one with ✏️ Edit.`), true); return; }
    const cat = await elegirCategoria(n, cats.length ? cats : [FAV_GENERAL]);
    if (!cat) return;
    if (!cats.includes(cat)) {
      if (cats.length >= FAV_MAX_CATS) { toast(LG(`Máximo ${FAV_MAX_CATS} categorías.`, `${FAV_MAX_CATS} categories at most.`), true); return; }
      cats = cats.concat([cat]);
    }
    const nombre = [r.indicativo, r.descripcion, r.ubicacion].filter(Boolean).join(" · ").slice(0, 60);
    favs = favs.concat([{ nodo: n, nombre, categoria: cat }]);
    b = $(`[data-busfav="${n}"]`) || b;
  }
  busy(b, true, "…");
  try {
    const res = await run(() => api("api/sesiones/favoritos", { method: "PUT", json: { favoritos: favs, categorias: cats } }),
      quitar ? LG(`Nodo ${n} quitado de favoritos`, `Node ${n} removed from favorites`)
        : LG(`Nodo ${n} agregado a «${favs[favs.length - 1].categoria}»`, `Node ${n} added to “${favs[favs.length - 1].categoria}”`));
    guardarLocal(res.favoritos, res.categorias);
  } catch {} finally { busy(b, false); }
}
$("#busList").onclick = async (e) => {
  const fb = e.target.closest("[data-busfav]"); if (fb) return busFavorito(fb);
  const b = e.target.closest("[data-buscon]"); if (!b) return;
  const n = b.dataset.buscon, sel = $("#sesConnect").modo, modo = sel.value;
  const modoTxt = sel.options[sel.selectedIndex].text.toLowerCase();
  const ya = (S.ses.enlaces || []).some((x) => x.nodo === n);
  if (!(await confirmBox(ya ? LG(`El nodo ${n} ya está conectado. ¿Cambiarlo a ${modoTxt}?`, `Node ${n} is already connected. Change it to ${modoTxt}?`)
    : LG(`¿Conectar el nodo ${n} como ${modoTxt}?`, `Connect node ${n} as ${modoTxt}?`), LG("Conectar", "Connect"), false))) return;
  try {
    await run(() => api("api/sesiones/conectar", { method: "POST", json: { destino: n, modo, nodo: S.ses.nodo } }), "Conectando " + n);
    setTimeout(loadSesiones, 2500);
  } catch {}
};
$("#sesAll").onclick = async () => {
  const n = (S.ses.enlaces || []).length;
  if (!(await confirmBox(`¿Desconectar los ${n} enlaces del nodo ${S.ses.nodo}? También se sueltan los permanentes.`, "Desconectar todos"))) return;
  try {
    await run(() => api("api/sesiones/desconectar", { method: "POST", json: { nodo: S.ses.nodo } }), "Desconectando todos");
    setTimeout(loadSesiones, 3000);
  } catch {}
};

/* IRLPvCON: el admin lo apaga o enciende desde Ajustes → Sistema */
async function loadVcon(be) {
  const box = $("#vconBox");
  if (be !== "irlp") { box.classList.add("hidden"); return; }
  let st;
  try { st = await api("api/irlp/vcon"); } catch { box.classList.add("hidden"); return; }
  box.classList.toggle("hidden", !st.instalado);
  if (!st.instalado) return;
  box.innerHTML = `<div class="upd-head"><div><b>IRLPvCON</b> <span class="chip ${st.encendido ? "warn" : "ok"}">${st.encendido ? "Encendido" : "Apagado"}</span>
      <div class="muted" style="font-size:.84rem">La consola web vieja de IRLP (/irlpvcon/). Su contraseña viaja sin cifrar y no tiene límite de intentos; ASLSCAN hace lo mismo con tus usuarios. Al apagarla, Apache deja de servirla; al encenderla vuelve exactamente como estaba.</div></div>
    <button type="button" class="btn sm ${st.encendido ? "danger-soft" : ""}" id="btnVcon" data-on="${st.encendido ? 0 : 1}">${st.encendido ? "Apagar IRLPvCON" : "Encender IRLPvCON"}</button></div>`;
  $("#btnVcon").onclick = async (e) => {
    const encender = e.target.dataset.on === "1";
    if (!encender && !(await confirmBox("¿Apagar IRLPvCON? Nadie podrá abrir /irlpvcon/ hasta que lo vuelvas a encender aquí.", "Apagar"))) return;
    try { await run(() => api("api/irlp/vcon", { method: "POST", json: { encender } }), encender ? "IRLPvCON encendido" : "IRLPvCON apagado"); } catch {}
    loadVcon(be);
  };
}


/* ── Usuarios, roles y sesiones ─────────────────────────────────────────────── */
const ROL_TXT = { admin: "Administrador", operador: "Operador", lectura: "Solo lectura" };
const isAdmin = () => S.me && S.me.rol === "admin";
const initials = (u) => ((u.nombre || u.usuario || "?").trim().split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w))
  .map((w) => w[0]).join("").slice(0, 2) || "?").toUpperCase();
function applyRole() {
  const u = S.me || {};
  document.body.classList.remove("rol-admin", "rol-operador", "rol-lectura");
  if (u.rol) document.body.classList.add("rol-" + u.rol);
  $("#userAvatar").innerHTML = avatarInner(u);
  // Ajustes es del nodo: solo el admin. Lo personal está en «Mi perfil».
  $('#tabs [data-tab="ajustes"]').classList.toggle("hidden", u.rol !== "admin");
  $("#userName").textContent = u.nombre || u.usuario || "";
  $("#userRole").textContent = (u.usuario ? u.usuario + " · " : "") + (ROL_TXT[u.rol] || "");
}
async function logoutNow() {
  liveStop();
  await api("api/logout", { method: "POST" }).catch(() => {});
  S.me = null; showLogin();
}
$("#btnSideLogout").onclick = logoutNow;

function uaShort(ua) {
  ua = ua || "";
  const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|python/i.test(ua) ? "Programa" : "Navegador";
  const o = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return o ? `${b} en ${o}` : b;
}
function ago(ts) {
  const s = Math.max(0, Math.round((Date.now() + (S.skew || 0)) / 1000 - ts));
  if (s < 90) return "ahora";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} d`;
}
function sessionRows(list, mine, showUser) {
  if (!list.length) return '<p class="muted">No hay sesiones abiertas.</p>';
  return list.map((s) => `<div class="srow">
      <div class="sico"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg></div>
      <div class="sinfo"><b>${esc(uaShort(s.agente))}</b>${s.id === mine ? ' <span class="chip ok">Esta sesión</span>' : ""}
        <small>${showUser ? `<b>${esc(s.nombre || s.usuario)}</b> (${esc(s.usuario)}) · ` : ""}${esc(s.ip || "IP desconocida")} · activa ${ago(s.ultima)} · entró ${ago(s.creada)}</small></div>
      ${s.id === mine ? "" : `<button type="button" class="btn icon ghost ses-out" data-close-ses="${s.id}" title="Cerrar la sesión en ese equipo" aria-label="Cerrar la sesión en ese equipo"><svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/></svg></button>`}
    </div>`).join("");
}
$("#meLang").onchange = async (e) => {
  const l = e.target.value;
  try { await api("api/mi-idioma", { method: "PUT", json: { idioma: l } }); window.hamnaSetLang(l); }
  catch (err) { toast(err.message, true); }
};
async function loadMyAccount() {
  const u = S.me || {};
  $("#meLang").value = window.HAMNA_LANG;
  $("#meAvatar").innerHTML = avatarInner(u);
  $("#btnFotoDel").classList.toggle("hidden", !u.foto);
  $("#meName").textContent = u.nombre || u.usuario || "";
  $("#meNombre").value = u.nombre || "";
  $("#meRole").textContent = `${u.usuario || ""} · ${ROL_TXT[u.rol] || ""}`;
  try {
    const r = await api("api/mis-sesiones");
    $("#mySessions").innerHTML = sessionRows(r.sesiones, r.mi_sesion, false);
    loadMiTelegram();
    // «Cerrar las demás» solo vale la pena con 2 o más sesiones en otros equipos
    $("#btnCloseOthers").classList.toggle("hidden", r.sesiones.filter((s) => s.id !== r.mi_sesion).length < 2);
  } catch (e) { $("#mySessions").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
const ROL_AYUDA = {
  admin: "Todo, incluidos usuarios, favoritos, ajustes y respaldos.",
  operador: "Conecta y desconecta nodos (en la página y en el bot de Telegram).",
  lectura: "Solo ve el Dashboard y los nodos, y escucha en vivo; no puede cambiar nada.",
};
async function loadUsers() {
  let r;
  try { r = await api("api/usuarios"); } catch (e) { $("#userList").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  S.users = r.usuarios;
  $("#userList").innerHTML = r.usuarios.map((u) => `<div class="urow ${u.activo ? "" : "off"}">
      <div class="avatar">${avatarInner(u)}</div>
      <div class="uinfo"><b>${esc(u.nombre || u.usuario)}</b>${u.id === r.yo ? ' <span class="chip ok">Tú</span>' : ""}
        <small>${esc(u.usuario)} · ${u.ultimo_acceso ? "último acceso " + esc(u.ultimo_acceso.slice(0, 16)) : "nunca ha entrado"}${u.sesiones ? ` · ${u.sesiones} sesión${u.sesiones > 1 ? "es" : ""} abierta${u.sesiones > 1 ? "s" : ""}` : ""}</small>
        ${tgLinea(u)}</div>
      <span class="chip rol-${u.rol}">${esc(u.rol_nombre)}</span>
      ${u.activo ? "" : '<span class="chip warn">Desactivado</span>'}
      <div class="mini"><button type="button" class="btn" data-uedit="${u.id}" title="Editar">✎</button>
        ${u.id === r.yo ? "" : `<button type="button" class="btn" data-udel="${u.id}" title="Borrar">🗑</button>`}</div>
    </div>`).join("");
  $("#allSessions").innerHTML = sessionRows(r.sesiones, r.mi_sesion, true);
  const lk = r.bloqueos || [];
  $("#lockBox").classList.toggle("hidden", !lk.length);
  $("#lockBox").innerHTML = lk.length ? `<div class="tl-warn row gap wrap" style="justify-content:space-between;margin-top:14px">
      <span>🔒 Bloqueados por intentos fallidos: ${lk.map((l) => esc(l.clave.replace("|", " desde ")) + ` (${Math.ceil(l.segundos / 60)} min)`).join(", ")}</span>
      <button type="button" class="btn sm" id="btnUnlock">Desbloquear</button></div>` : "";
}
/* Telegram de cada usuario: con quién está vinculado y cuándo usó el bot por última vez */
const tgUso = (u) => u.tg_ultimo ? `<span>usó el bot ${esc(ago(u.tg_ultimo))}</span>` : `<span>vinculado, sin usar</span>`;
function tgLinea(u) {
  if (!u.tg) return `<small class="muted tg-line"><span>Sin Telegram</span></small>`;
  return `<small class="tg-line" title="${u.tg_desde ? "Vinculado el " + esc(fmtTs(u.tg_desde)) : ""}"><span>📲 ${esc(u.tg_nombre || "Telegram")}</span> · ${tgUso(u)}</small>`;
}
function userForm(u) {
  const isNew = !u;
  u = u || { usuario: "", nombre: "", rol: "operador", activo: 1 };
  openModal(isNew ? "Nuevo usuario" : "Editar usuario", `<form id="ufForm" autocomplete="off">
      <div class="grid2">
        <label>Usuario<input name="usuario" value="${esc(u.usuario)}" ${isNew ? "required" : "disabled"} pattern="[A-Za-z0-9._\\-]{2,32}" autocapitalize="off" spellcheck="false">
          <small>Para entrar. Letras, números, punto o guion.</small></label>
        <label>Nombre<input name="nombre" value="${esc(u.nombre || "")}" placeholder="Pedro · XE2ABC"></label>
      </div>
      <label>Rol<select name="rol">${Object.entries(ROL_TXT).map(([k, v]) => `<option value="${k}" ${u.rol === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <small id="ufRolHelp"></small></label>
      <label>${isNew ? "Contraseña" : "Contraseña nueva"}<input name="password" type="password" autocomplete="new-password" minlength="8" ${isNew ? "required" : ""} placeholder="${isNew ? "" : "Déjala vacía para no cambiarla"}">
        <small>Al menos 8 caracteres.${isNew ? "" : " Si la cambias, se cierran sus sesiones."}</small></label>
      ${isNew ? "" : `<label class="check"><input type="checkbox" name="activo" ${u.activo ? "checked" : ""}> Activo (si lo desactivas, sale de inmediato y no puede entrar)</label>`}
      ${!isNew && u.tg ? `<div class="row gap wrap tg-box" style="justify-content:space-between;align-items:center;margin:10px 0">
          <span><b>📲 Telegram:</b> <span>${esc(u.tg_nombre || "vinculado")}</span> · ${tgUso(u)}${u.tg_desde ? ` · <span>vinculado el ${esc(fmtTs(u.tg_desde))}</span>` : ""}</span>
          <button type="button" class="btn sm" id="ufTgOff">Desvincular Telegram</button></div>` : ""}
      <div class="modal-actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">${isNew ? "Crear usuario" : "Guardar"}</button></div>
    </form>`);
  const uf = $("#ufForm");
  const rolUi = () => {
    $("#ufRolHelp").textContent = ROL_AYUDA[uf.rol.value] || "";
  };
  uf.rol.onchange = rolUi; rolUi();
  const tgOff = $("#ufTgOff");
  if (tgOff) tgOff.onclick = async () => {
    if (!(await confirmBox(`¿Desvincular el Telegram de «${u.usuario}»? El bot deja de reconocerlo hasta que lo vuelva a vincular desde Mi perfil.`, "Desvincular"))) return;
    try { await run(() => api("api/usuarios/" + u.id, { method: "PUT", json: { desvincular_tg: true } }), "Telegram desvinculado"); closeModal(); loadUsers(); } catch {}
  };
  $("#ufForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, body = { nombre: f.nombre.value, rol: f.rol.value };
    if (f.password.value) body.password = f.password.value;
    try {
      if (isNew) { body.usuario = f.usuario.value.trim(); await api("api/usuarios", { method: "POST", json: body }); }
      else { body.activo = f.activo.checked; await api("api/usuarios/" + u.id, { method: "PUT", json: body }); }
      closeModal(); toast(isNew ? "Usuario creado" : "Usuario guardado"); loadUsers();
    } catch (err) { toast(err.message, true); }
  };
}
/* ── Ajustes → Celulares (usuarios IAX) ──────────────────────────────────── */
const MOV_TIPO = {
  radio: ["Radio", "Radio", "QSO One, DVSwitch Mobile, iaxRpt", "con botón de PTT", "with a PTT button"],
  telefono: ["Teléfono", "Phone", "Zoiper, DVSwitch Mobile", "modo teléfono; aparece como INDICATIVO-P", "phone mode; shows up as CALLSIGN-P"],
};
const MOV_CTX = { radio: "iaxrpt", telefono: "iax-client" };
const movHost = () => (S.mov && S.mov.host) || location.hostname;
async function loadMoviles() {
  try { S.mov = await api("api/moviles"); } catch (e) { $("#movBox").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  renderMoviles();
}
function renderMoviles() {
  const st = S.mov, box = $("#movBox");
  if (!st.disponible) { box.innerHTML = `<p class="muted">${esc(st.motivo || "")}</p>`; return; }
  const q = (S.movQ || "").toLowerCase();
  const us = st.usuarios.filter((u) => !q || (u.usuario + " " + u.indicativo).toLowerCase().includes(q));
  const privada = !st.host && /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(location.hostname);
  let h = "";
  if (!st.asterisk) h += `<div class="tl-warn">⚠ ${LG("Asterisk no contesta: los cambios se guardan y se toman cuando arranque.", "Asterisk isn't answering: changes are saved and take effect when it starts.")}</div>`;
  for (const a of st.avisos) {
    if (a.tipo === "radio" || st.usuarios.some((u) => u.tipo === a.tipo && !u.fijo))
      h += `<div class="tl-warn">⚠ ${LG(`extensions.conf no tiene el nodo ${esc(st.nodo)} en el contexto [${a.contexto}]: los usuarios de tipo ${MOV_TIPO[a.tipo][0]} no podrán entrar.`, `extensions.conf doesn't have node ${esc(st.nodo)} in context [${a.contexto}]: ${MOV_TIPO[a.tipo][1]} users won't be able to connect.`)}</div>`;
  }
  h += `<div class="card mov-con"><h3>🌐 ${LG("Dirección del nodo para las aplicaciones", "Node address for the apps")}</h3>
    <div class="grid2"><label>${LG("Dirección", "Address")}<input id="movHost" value="${esc(st.host)}" placeholder="${esc(location.hostname)}" spellcheck="false" autocapitalize="off"></label>
      <label>${LG("Puerto UDP (desde internet)", "UDP port (from the internet)")}<input id="movPuerto" inputmode="numeric" value="${st.puerto_fijo ? st.puerto : ""}" placeholder="${st.puerto_local}"></label></div>
    <p class="muted">${LG(`Es lo que cada quien pone en su aplicación. Asterisk usa el puerto UDP <b>${st.puerto_local}</b> en este equipo: el router debe mandar el puerto de fuera a ese.`, `This is what each person enters in their app. Asterisk uses UDP port <b>${st.puerto_local}</b> on this machine: the router must forward the outside port to it.`)}${privada ? `<br>⚠ ${LG("Estás entrando con una dirección local: escribe la de internet para poder compartirla.", "You're on a local address: enter the internet one so you can share it.")}` : ""}</p>
    <button type="button" class="btn sm" data-mov="conexion">${LG("Guardar dirección", "Save address")}</button></div>`;
  h += `<div class="row gap wrap mov-barra"><input id="movBuscar" placeholder="${LG("Buscar indicativo o usuario…", "Search callsign or user…")}" value="${esc(S.movQ || "")}">
    <button type="button" class="btn primary" data-mov="nuevo">+ ${LG("Nuevo usuario", "New user")}</button></div>`;
  h += `<div class="ulist" translate="no">${us.map((u) => {
    const t = MOV_TIPO[u.tipo];
    return `<div class="urow"><div class="avatar">${u.tipo === "radio" ? "📻" : "📞"}</div>
      <div class="uinfo"><b>${esc(u.indicativo || u.usuario)}</b><small>${LG("usuario", "user")}: ${esc(u.usuario)} · ${esc(t[2])}</small>
        ${u.fijo === "repetido" ? `<small>⚠ ${LG("Está repetido en los archivos de IAX: corrígelo a mano", "Duplicated in the IAX files: fix it by hand")}</small>` : u.fijo ? `<small>${LG("Cuenta compartida de iax.conf (se cambia ahí)", "Shared account in iax.conf (change it there)")}</small>` : ""}</div>
      <span class="chip ${u.tipo === "radio" ? "ok" : "asl"}">${LG(t[0], t[1])}</span>
      ${u.cargado === false ? `<span class="chip warn">${LG("Sin cargar", "Not loaded")}</span>` : ""}
      ${u.fijo ? "" : `<div class="mini"><button type="button" class="btn" data-mov="datos" data-u="${esc(u.usuario)}" title="${LG("Ver sus datos de conexión", "Show connection details")}">📱</button>
        <button type="button" class="btn" data-mov="editar" data-u="${esc(u.usuario)}" title="${LG("Editar", "Edit")}">✎</button>
        <button type="button" class="btn" data-mov="borrar" data-u="${esc(u.usuario)}" title="${LG("Borrar", "Delete")}">🗑</button></div>`}</div>`;
  }).join("") || `<p class="muted" style="padding:12px 14px">${q ? LG("Nada coincide con la búsqueda", "Nothing matches your search") : LG("Todavía no hay usuarios", "No users yet")}</p>`}</div>
    <p class="muted">${LG("Da acceso solo a radioaficionados con licencia: pueden transmitir por tu nodo. Estos usuarios no pasan por las listas de permitidos y bloqueados.", "Only give access to licensed hams: they can transmit through your node. These users bypass the allow and deny lists.")}</p>`;
  const foco = document.activeElement && document.activeElement.id === "movBuscar";
  box.innerHTML = h;
  if (foco) { const i = $("#movBuscar"); i.focus(); i.selectionStart = i.selectionEnd = i.value.length; }
}
function movHecho(r, msg) {
  S.mov = r.estado; renderMoviles();
  toast(r.aplicado ? msg : LG("Guardado; se toma cuando Asterisk arranque", "Saved; it takes effect when Asterisk starts"));
}
function movEditor(u) {
  const st = S.mov, nuevo = !u;
  u = u || { usuario: "", indicativo: "", tipo: "radio" };
  openModal(nuevo ? LG("Nuevo acceso", "New access") : LG("Editar acceso de ", "Edit access for ") + u.usuario, `<form id="movForm" autocomplete="off" translate="no">
    <div class="grid2"><label>${LG("Indicativo", "Callsign")}<input name="indicativo" value="${esc(u.indicativo)}" maxlength="${Math.max(8, u.indicativo.length)}" required placeholder="XE2ABC" spellcheck="false" autocapitalize="characters"><small>${LG("Así aparece en el Dashboard. Hasta 8 letras.", "Shown on the Dashboard. Up to 8 characters.")}</small></label>
      <label>${LG("Usuario", "Username")}<input name="usuario" value="${esc(u.usuario)}" maxlength="15" ${nuevo ? "" : "disabled"} placeholder="${LG("el indicativo", "the callsign")}" spellcheck="false" autocapitalize="off"><small>${LG("Para entrar; distingue mayúsculas. Vacío = el indicativo.", "To sign in; case-sensitive. Empty = the callsign.")}</small></label></div>
    <label>${LG("Tipo de aplicación", "App type")}<select name="tipo">${Object.entries(MOV_TIPO).map(([k, t]) => `<option value="${k}" ${k === u.tipo ? "selected" : ""}>${esc(LG(t[0], t[1]))} — ${esc(t[2])} (${esc(LG(t[3], t[4]))})</option>`).join("")}</select>
      <small>${LG("QSO One necesita el tipo Radio.", "QSO One needs the Radio type.")}${nuevo ? "" : " " + LG("Al cambiar el tipo se conserva la contraseña, pero la aplicación que usa ahora podría dejar de entrar.", "Changing the type keeps the password, but the app they use now might stop connecting.")}</small></label>
    <label>${nuevo ? LG("Contraseña", "Password") : LG("Contraseña nueva", "New password")}<div class="row gap mov-clave"><input name="clave" value="${nuevo ? esc(st.sugerida) : ""}" minlength="10" maxlength="40" pattern="[-A-Za-z0-9._@%+!]{10,40}" ${nuevo ? "required" : ""} placeholder="${nuevo ? "" : LG("Vacía = no cambiarla", "Empty = keep it")}" autocomplete="off" spellcheck="false" autocapitalize="off">
      <button type="button" class="btn sm" id="movGen">🎲 ${LG("Generar", "Generate")}</button></div><small>${LG("De 10 a 40 letras, números o . _ @ % + ! -", "10 to 40 letters, numbers or . _ @ % + ! -")}</small></label>
    <div class="modal-actions"><button type="button" class="btn" id="movNo">${LG("Cancelar", "Cancel")}</button><button class="btn primary">${nuevo ? LG("Crear acceso", "Create access") : LG("Guardar", "Save")}</button></div></form>`);
  const f = $("#movForm");
  $("#movNo").onclick = closeModal;
  $("#movGen").onclick = () => {
    const L = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = new Uint32Array(14);
    crypto.getRandomValues(r);
    f.clave.value = Array.from(r, (x) => L[x % L.length]).join("");
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector("button.primary"); if (b.disabled) return;
    b.disabled = true;
    try {
      const r = await api("api/moviles", { method: "POST", json: { antes: nuevo ? "" : u.usuario, usuario: f.usuario.value.trim(),
        indicativo: f.indicativo.value.trim(), tipo: f.tipo.value, clave: f.clave.value } });
      const conClave = nuevo || f.clave.value || f.tipo.value !== u.tipo;
      closeModal(); movHecho(r, nuevo ? LG("Acceso creado", "Access created") : LG("Acceso guardado", "Access saved"));
      if (conClave) movDatos(r.usuario);
    } catch (err) { b.disabled = false; toast(err.message, true); }
  };
}
async function movDatos(usuario) {
  let d;
  try { d = await api("api/moviles/datos", { method: "POST", json: { usuario } }); } catch (e) { toast(e.message, true); return; }
  const st = S.mov, radio = d.tipo === "radio";
  const filas = [[LG("Servidor", "Host"), movHost()], [LG("Puerto", "Port"), st.puerto], [LG("Nodo", "Node"), st.nodo],
    [LG("Usuario", "Username"), d.usuario], [LG("Contraseña", "Password"), d.clave], ["Caller ID", d.indicativo || d.usuario]]
    .concat(radio ? [["Called Context", MOV_CTX.radio]] : []);
  const pasos = radio ? [
    ["QSO One", LG("Networks → IAX Direct → Add Credential, y copia estos datos. Conviene usar la versión 2.6.0 o más nueva.", "Networks → IAX Direct → Add Credential, then copy these details. Version 2.6.0 or newer is best.")],
    ["DVSwitch Mobile", LG("Cuenta IAX2 (modo IAXRpt) con estos datos; Caller Number: 0 y marca Phone Mode.", "IAX2 account (IAXRpt mode) with these details; Caller Number: 0 and check Phone Mode.")],
  ] : [["Zoiper", LG(`Cuenta IAX2 con estos datos; para entrar marca ${st.nodo}.`, `IAX2 account with these details; dial ${st.nodo} to connect.`)]];
  const texto = [LG(`Acceso al nodo ${st.nodo}`, `Access to node ${st.nodo}`), ...filas.map(([k, v]) => `${k}: ${v}`), "", ...pasos.map(([a, t]) => `${a}: ${t}`)].join("\n");
  openModal(LG("Datos de conexión de ", "Connection details for ") + (d.indicativo || d.usuario), `<div translate="no">
    <dl class="mov-datos">${filas.map(([k, v]) => `<dt>${esc(k)}</dt><dd><code>${esc(String(v))}</code></dd>`).join("")}</dl>
    ${pasos.map(([a, t]) => `<p><b>${esc(a)}:</b> ${esc(t)}</p>`).join("")}
    <p class="muted">${LG("Mándaselos solo a esa persona, por un medio privado.", "Send them only to that person, over a private channel.")}</p>
    <div class="modal-actions"><button type="button" class="btn" id="movNo">${LG("Cerrar", "Close")}</button><button type="button" class="btn primary" id="movCopiar">📋 ${LG("Copiar todo", "Copy all")}</button></div></div>`);
  $("#movNo").onclick = closeModal;
  $("#movCopiar").onclick = async () => {
    try { await navigator.clipboard.writeText(texto); }
    catch {                                   // sin https no hay portapapeles
      const t = document.createElement("textarea");
      t.value = texto; $("#modalBody").appendChild(t); t.select();
      const bien = document.execCommand("copy"); t.remove();
      if (!bien) return toast(LG("No se pudo copiar: selecciónalo a mano", "Couldn't copy: select it by hand"), true);
    }
    toast(LG("Datos copiados", "Details copied"));
  };
}
$("#movBox").addEventListener("input", (e) => {
  if (e.target.id !== "movBuscar") return;
  // Que buscar no borre lo que se esté escribiendo en la dirección
  const h = $("#movHost").value, p = $("#movPuerto").value;
  S.movQ = e.target.value; renderMoviles();
  $("#movHost").value = h; $("#movPuerto").value = p;
});
// Están dentro del formulario de Ajustes: Enter aquí no debe guardar los demás ajustes
$("#movBox").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
  e.preventDefault();
  if (e.target.id !== "movBuscar") $('#movBox [data-mov="conexion"]').click();
});
$("#movBox").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-mov]"); if (!b) return;
  const a = b.dataset.mov, n = b.dataset.u, u = ((S.mov || {}).usuarios || []).find((x) => x.usuario === n);
  if (a === "nuevo") return movEditor(null);
  if (a === "editar" && u) return movEditor(u);
  if (a === "datos") return movDatos(n);
  if (a === "conexion") {
    try { movHecho(await api("api/moviles/conexion", { method: "POST", json: { host: $("#movHost").value, puerto: $("#movPuerto").value } }), LG("Dirección guardada", "Address saved")); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (a === "borrar") {
    if (!(await confirmBox(LG(`¿Borrar el acceso de «${n}»? Ya no podrá volver a entrar. Si está conectado ahora, sigue hasta que se desconecte.`, `Delete access for "${n}"? They won't be able to connect again. If connected now, they stay until they disconnect.`), LG("Borrar", "Delete")))) return;
    try { movHecho(await api("api/moviles/borrar", { method: "POST", json: { usuario: n } }), LG("Acceso borrado", "Access deleted")); }
    catch (err) { toast(err.message, true); }
  }
});

$("#btnUserNew").onclick = () => userForm(null);
$("#userList").onclick = async (e) => {
  const ed = e.target.closest("[data-uedit]"), del = e.target.closest("[data-udel]");
  if (ed) return userForm(S.users.find((u) => u.id === +ed.dataset.uedit));
  if (del) {
    const u = S.users.find((x) => x.id === +del.dataset.udel);
    if (!(await confirmBox(`¿Borrar el usuario «${u.usuario}»? Se cierran sus sesiones. Si solo quieres quitarle el acceso por un tiempo, mejor desactívalo.`, "Borrar"))) return;
    try { await run(() => api("api/usuarios/" + u.id, { method: "DELETE" }), "Usuario borrado"); loadUsers(); } catch {}
  }
};
$("#lockBox").onclick = async (e) => {
  if (!e.target.closest("#btnUnlock")) return;
  try { await run(() => api("api/usuarios/desbloquear", { method: "POST" }), "Desbloqueado"); loadUsers(); } catch {}
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-close-ses]"); if (!b) return;
  try {
    await run(() => api("api/mis-sesiones/" + b.dataset.closeSes, { method: "DELETE" }), "Sesión cerrada");
    if (!$("#perfil").classList.contains("hidden")) loadMyAccount();
    if (S.tab === "ajustes" && S.setSec === "usuarios") loadUsers();
  } catch {}
});
$("#btnCloseOthers").onclick = async () => {
  if (!(await confirmBox("¿Cerrar todas tus sesiones en otros equipos?", "Cerrar las demás"))) return;
  try { await run(() => api("api/mis-sesiones/otras", { method: "POST" }), "Listo: solo queda esta sesión"); loadMyAccount(); } catch {}
};


/* ── Ajustes → Nodo: tipo de nodo (duplex de rpt.conf) ─────────────────────────
   Decide si hay tono de cortesía y cola y si el nodo repite lo que recibe. Va en rpt.conf (sección del nodo),
   con su propio botón: «Guardar ajustes» no lo toca. Se aplica al reiniciar Asterisk (ofrecerAplicar). */
const DUPLEX_TXT = [
  ["Sin tono ni cola", "No courtesy tone or hang time", "Para un controlador de repetidor externo. Sin tonos de cortesía ni cola.", "For an external repeater controller. No courtesy tones or hang time."],
  ["Simplex o radio de enlace", "Simplex or link radio", "Con tono de cortesía y cola; no repite el audio. Para un nodo simplex o un radio que entra a un repetidor externo.", "Courtesy tone and hang time; doesn't repeat audio. For a simplex node or a radio that goes into an external repeater."],
  ["Repetidor", "Repeater", "Repite el audio, con tono de cortesía y cola. Solo si el nodo ES el repetidor.", "Repeats audio, with courtesy tone and hang time. Only if the node IS the repeater."],
  ["Dúplex sin repetir", "Duplex without repeating", "Dúplex con tono de cortesía y cola, pero no repite el audio.", "Full duplex with courtesy tone and hang time, but doesn't repeat audio."],
  ["Repetidor sin autopatch", "Repeater without autopatch", "Como repetidor, pero repite el audio solo cuando el autopatch está apagado.", "Like a repeater, but repeats audio only when the autopatch is down."]];
const duplexTxt = (v) => (DUPLEX_TXT[v] ? LG(DUPLEX_TXT[v][0], DUPLEX_TXT[v][1]) : "");
async function loadDuplex() {
  const box = $("#duplexBox");
  if (!box) return;
  let st = null;
  if (isAdmin()) { try { st = await api("api/tonos"); } catch {} }
  const r = st && st.disponible && (st.interruptores || {}).duplex;
  if (!r) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  S.dupSt = st; S.dupEd = r.valor != null ? r.valor : r.fabrica;
  box.classList.remove("hidden");
  renderDuplex();
}
function renderDuplex() {
  const box = $("#duplexBox"), st = S.dupSt, r = st.interruptores.duplex, v = S.dupEd;
  const actual = r.valor != null ? r.valor : r.fabrica, cambiado = v !== actual;
  const orig = cambiado ? LG(`cambiado: se escribe en [${esc(st.nodo)}] al guardar`, `changed: written to [${esc(st.nodo)}] on save`)
    : r.de && r.propio ? LG(`escrito en [${esc(r.de)}]`, `set in [${esc(r.de)}]`)
    : r.de ? LG(`de la plantilla [${esc(r.de)}]`, `from template [${esc(r.de)}]`)
    : LG(`no está escrito · de fábrica: ${esc(r.fabrica)}`, `not set · default: ${esc(r.fabrica)}`);
  box.innerHTML = `<div class="bk-card"><h4>${LG("Tipo de nodo", "Node type")} <small class="muted">rpt.conf</small></h4>
    <div class="ct-param${cambiado ? " ct-cambiado" : ""}">
      <div class="ct-p-head"><b>${LG("Cómo trabaja el radio del nodo", "How the node's radio works")}</b><span class="ct-p-val"><code translate="no">duplex = ${r.texto === "" || r.texto == null ? "—" : esc(r.texto)}</code><small class="muted">${orig}</small></span></div>
      <p class="ct-p-desc">${LG("Decide si el nodo da tono de cortesía y cola, y si repite lo que recibe. Si el nodo es un radio que entra a un repetidor externo, usa 1; si el nodo ES el repetidor, 2.", "Decides whether the node gives a courtesy tone and hang time, and whether it repeats what it receives. If the node is a radio that goes into an external repeater, use 1; if the node IS the repeater, 2.")}</p>
      <p class="ct-p-vals muted">${esc(DUPLEX_TXT[v] ? LG(DUPLEX_TXT[v][2], DUPLEX_TXT[v][3]) : "")}</p>
      <div class="ct-p-ctl"><select id="duplexSel">${DUPLEX_TXT.map((_, i) => `<option value="${i}" ${i === v ? "selected" : ""}>${i} · ${esc(duplexTxt(i))}</option>`).join("")}</select>
        <button type="button" class="btn sm primary" id="btnDuplexGuardar" ${cambiado ? "" : "disabled"}>${LG("Guardar en rpt.conf", "Save to rpt.conf")}</button></div>
    </div>
    <p class="muted ct-ayuda">${LG("Cambiarlo afecta todo el audio del radio. Se guarda aparte de «Guardar ajustes», con copia de rpt.conf, y se aplica al reiniciar Asterisk.", "Changing it affects all of the radio's audio. It's saved apart from «Save settings», with a copy of rpt.conf, and applies when Asterisk restarts.")}</p></div>`;
}
document.addEventListener("change", (e) => {
  if (e.target.id !== "duplexSel") return;
  S.dupEd = +e.target.value;
  renderDuplex();
});
document.addEventListener("click", async (e) => {
  const ir = e.target.closest && e.target.closest("[data-irset]");
  if (ir) { e.preventDefault(); return showSet(ir.dataset.irset); }
  if (!e.target.closest || !e.target.closest("#btnDuplexGuardar")) return;
  const r = S.dupSt.interruptores.duplex, antes = r.valor != null ? r.valor : r.fabrica, v = S.dupEd;
  if (!(await confirmBox(LG(`¿Cambiar el tipo de nodo de ${antes} (${duplexTxt(antes)}) a ${v} (${duplexTxt(v)})? Cambia todo el audio del radio: si no estás seguro, cancela.`,
    `Change the node type from ${antes} (${duplexTxt(antes)}) to ${v} (${duplexTxt(v)})? It changes all of the radio's audio: if you're not sure, cancel.`), LG("Cambiar", "Change")))) return;
  try {
    await api("api/tonos", { method: "PUT", json: { tonos: {}, uso: {}, borrar: [], tiempos: {}, interruptores: { duplex: v } } });
  } catch (err) { return toast(err.message, true); }
  toast(LG("Guardado en rpt.conf", "Saved to rpt.conf"));
  await loadDuplex();
  ofrecerAplicar(LG("El tipo de nodo", "The node type"));
});
/* «Silenciar todos / Regresar los tonos»: nounkeyct y linkunkeyct de un jalón (con copia; se aplica al reiniciar) */
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#btnCtSilencio");
  if (!b) return;
  if (tonosHaySucio()) return toast(LG("Primero guarda (o recarga para descartar) los cambios de abajo.", "First save (or reload to discard) the changes below."), true);
  const apagar = b.dataset.apagar === "1";
  if (!(await confirmBox(apagar
    ? LG("¿Silenciar todos los tonos de cortesía? Se escribe nounkeyct = 1 y linkunkeyct vacío en rpt.conf (con copia) y se recuerda el tono de los enlaces para regresarlo. Se aplica al reiniciar Asterisk.", "Silence all courtesy tones? nounkeyct = 1 and an empty linkunkeyct are written to rpt.conf (with a copy) and the links' tone is remembered to bring it back. Applies when Asterisk restarts.")
    : LG("¿Regresar los tonos de cortesía? nounkeyct = 0 y el tono de los enlaces vuelve al que tenía. Se aplica al reiniciar Asterisk.", "Bring the courtesy tones back? nounkeyct = 0 and the links' tone goes back to what it was. Applies when Asterisk restarts."),
    apagar ? LG("Silenciar", "Silence") : LG("Regresar", "Bring back"), false))) return;
  try { await api("api/tonos/silenciar", { method: "POST", json: { apagar } }); } catch (err) { return toast(err.message, true); }
  toast(LG("Guardado en rpt.conf", "Saved to rpt.conf"));
  await loadTonos();
  ofrecerAplicar(LG("El cambio de tonos", "The tone change"));
});
/* ── Tonos de cortesía (rpt.conf) ────────────────────────────────────────── */
const USOS_CT = [["unlinkedct", "Sin enlaces", "Al soltar el PTT en el radio cuando el nodo no está conectado a ningún otro"],
  ["linkunkeyct", "Al soltar alguien que llega por un enlace", "Cuando termina de hablar alguien desde otro nodo"],
  ["remotect", "Con una base remota enlazada", "Casi nunca se usa"]];
const CT_EN = { "Sin enlaces": "Not linked", "Al soltar alguien que llega por un enlace": "When someone on a link unkeys",
  "Con una base remota enlazada": "With a remote base linked", "Enlazado en transceptor": "Linked in transceive",
  "Enlazado solo en monitor": "Linked in monitor only",
  "Al soltar el PTT en el radio cuando el nodo no está conectado a ningún otro": "When the radio unkeys and the node isn't connected to any other",
  "Cuando termina de hablar alguien desde otro nodo": "When someone on another node stops talking", "Casi nunca se usa": "Rarely used",
  "Al soltar el PTT en el radio mientras hay enlaces en transceptor (casi siempre: es el que más se oye)": "When the radio unkeys while there are transceive links (almost always: it's the one heard most)",
  "Al soltar el PTT en el radio cuando todos los enlaces son solo de monitor": "When the radio unkeys and every link is monitor only" };
const ENLACE_CT = { remotetx: ["Enlazado en transceptor", "Al soltar el PTT en el radio mientras hay enlaces en transceptor (casi siempre: es el que más se oye)"],
  remotemon: ["Enlazado solo en monitor", "Al soltar el PTT en el radio cuando todos los enlaces son solo de monitor"] };
const ctLG = (t) => LG(t, CT_EN[t] || t);
const ctNum = (n) => +String(n).replace(/\D/g, "") || 0;
const ctResumen = (segs) => segs ? segs.filter((x) => x[0] || x[1]).map((x) => x[1] ? `${x[0]}+${x[1]} Hz` : `${x[0]} Hz`).join(" · ") +
  ` · ${segs.reduce((a, x) => a + x[2], 0)} ms` : LG("archivo de sonido", "sound file");
let tonoCtx = null;
function tonoTocar(segs) {
  if (!segs || !segs.length) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!tonoCtx) tonoCtx = new Ctx();
  const ctx = tonoCtx;
  if (ctx.state === "suspended") ctx.resume();
  let t = ctx.currentTime + 0.05;
  for (const [f1, f2, ms, amp] of segs) {
    const dur = ms / 1000, vol = Math.min(0.9, amp / 8192) * ((f1 && f2) ? 0.5 : 1);
    for (const f of [f1, f2]) {
      if (!f || !vol) continue;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.type = "sine";
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004);
      g.gain.setValueAtTime(vol, t + Math.max(0.005, dur - 0.004)); g.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + dur + 0.01);
    }
    t += dur;
  }
}
function ctNuevo(segs, nota) {
  const ed = S.tonosEd;
  let i = 1; while (ed.tonos["ct" + i] !== undefined && !ed.borrar.includes("ct" + i)) i++;
  if (i > 99) return toast(LG("Ya no hay lugar: van de ct1 a ct99", "No room left: they go from ct1 to ct99"), true);
  const n = "ct" + i;
  ed.borrar = ed.borrar.filter((x) => x !== n);
  ed.tonos[n] = segs.map((x) => x.slice()); S.tonosSucio.add(n);
  if (nota) S.ctNotas[n] = nota; else delete S.ctNotas[n];
  renderTonos();
  const c = $(`#tonosBox [data-ct="${n}"]`); if (c) c.scrollIntoView({ block: "center" });
}
function ctNotasCambiadas() {
  const st = S.tonosSt || {};
  return Object.keys(S.ctNotas || {}).filter((n) => (S.ctNotas[n] || "") !== (((st.tonos || []).find((x) => x.nombre === n) || {}).nota || ""));
}
function ctTocado(n) {
  const ed = S.tonosEd;
  S.tonosSucio.add(n);
  for (const [k, ct] of Object.entries(ed.enlace || {}))
    if (ct === n) { ed.tonos[k] = ed.tonos[n].map((x) => x.slice()); S.tonosSucio.add(k); }
}
async function loadTonos() {
  const box = $("#tonosBox");
  let st;
  try { st = await api("api/tonos"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  S.tonosSt = st;
  S.tonosEd = { tonos: {}, uso: {}, borrar: [] };
  for (const t of st.tonos || []) S.tonosEd.tonos[t.nombre] = t.segmentos ? t.segmentos.map((x) => x.slice()) : null;
  for (const [k] of USOS_CT) S.tonosEd.uso[k] = ((st.uso || {})[k] || {}).valor || "";
  S.tonosEd.tiempos = {};
  for (const [k, v] of Object.entries(st.tiempos || {})) S.tonosEd.tiempos[k] = v.valor;
  S.tonosEd.inter = {};
  for (const [k, v] of Object.entries(st.interruptores || {})) S.tonosEd.inter[k] = v.valor;
  S.tonosSucio = new Set();
  S.ctAbierto = S.ctAbierto || new Set();
  S.ctNotas = {};
  S.tonosEd.enlace = {};
  S.tonosEnlace0 = {};
  const igual = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  for (const k of Object.keys(ENLACE_CT)) {
    if (S.tonosEd.tonos[k] === undefined) continue;
    const vacio = !(((st.tonos || []).find((x) => x.nombre === k) || {}).valor || "").trim();
    const ct = vacio ? "-" : Object.keys(S.tonosEd.tonos).filter((n) => !ENLACE_CT[n]).sort((a, b) => ctNum(a) - ctNum(b))
      .find((n) => igual(S.tonosEd.tonos[n], S.tonosEd.tonos[k]));
    if (vacio) S.tonosEd.tonos[k] = [];
    S.tonosEd.enlace[k] = ct || "";
    S.tonosEnlace0[k] = ct || "";
  }
  renderTonos();
  if (st.aplicando && st.aplicando.estado === "aplicando") setTimeout(() => { if (S.setSec === "tonos") loadTonos(); }, 3000);
}
function renderTonos() {
  const box = $("#tonosBox"), st = S.tonosSt, ed = S.tonosEd;
  if (!st.disponible) { box.innerHTML = `<p class="muted">${esc(st.motivo || "")}</p>`; return; }
  const nombres = Object.keys(ed.tonos).filter((n) => !ed.borrar.includes(n) && !ENLACE_CT[n]).sort((a, b) => ctNum(a) - ctNum(b));
  const enlaceN = Object.keys(ENLACE_CT).filter((n) => ed.tonos[n] !== undefined);
  const ap = st.aplicando || {};
  const sucio = tonosHaySucio();
  const TIEMPO_TXT = {
    unkeywait: [LG("Pausa antes del tono", "Pause before the tone"), LG("Desde que sueltas el PTT hasta que el nodo transmite el tono. Si tu radio no alcanza a pasar a recibir, súbela (HamVOIP traía 800 ms).", "From when you release the PTT until the node transmits the tone. If your radio can't switch back to receive in time, raise it (HamVOIP used 800 ms).")],
    hangtime: [LG("Cola después del tono", "Hang time after the tone"), LG("Cuánto se queda transmitiendo el nodo después del tono.", "How long the node keeps transmitting after the tone.")] };
  const tiempos = Object.keys(st.tiempos || {}).filter((k) => TIEMPO_TXT[k]);
  let aviso = "";
  if (ap.estado === "aplicando") aviso = `<div class="upd-box new"><b>⏳ ${esc(ap.mensaje)}</b><div class="muted" style="font-size:.84rem">${LG("Los enlaces se cortan unos segundos y se reconectan solos.", "Links drop for a few seconds and reconnect by themselves.")}</div></div>`;
  else if (st.pendiente) aviso = `<div class="upd-box new"><div class="upd-head"><div><b>⚠ ${LG("Hay cambios guardados en rpt.conf que todavía no se aplican", "There are saved changes in rpt.conf not applied yet")}</b>
      <div class="muted" style="font-size:.84rem">${LG("Asterisk los lee al reiniciarse. Los enlaces se cortan unos segundos y se reconectan solos.", "Asterisk reads them when it restarts. Links drop for a few seconds and reconnect by themselves.")}</div></div>
      ${st.puede_aplicar ? `<button type="button" class="btn sm primary" id="btnTonosAplicar">${LG("Aplicar ahora (reinicia Asterisk)", "Apply now (restarts Asterisk)")}</button>` : `<span class="muted">${LG("Reinicia Asterisk desde la terminal del nodo (HamVOIP: astres.sh · ASL3: sudo systemctl restart asterisk)", "Restart Asterisk from the node's terminal (HamVOIP: astres.sh · ASL3: sudo systemctl restart asterisk)")}</span>`}</div></div>`;
  else if (ap.estado === "ok" || ap.estado === "error") aviso = `<div class="upd-box${ap.estado === "error" ? " new" : ""}"><b>${ap.estado === "ok" ? "✅" : "❌"} ${esc(ap.mensaje)}</b></div>`;
  const ctNombre = (n) => { const o = ((st.tonos || []).find((x) => x.nombre === n) || {}).nota || ""; const v = n in (S.ctNotas || {}) ? S.ctNotas[n] : o; return v ? ` · ${v}` : ""; };
  const opts = (sel) => `<option value="">${LG("— ninguno —", "— none —")}</option>` + nombres.map((n) =>
    `<option value="${esc(n)}" ${n === sel ? "selected" : ""}>${esc(n)}${esc(ctNombre(n))}</option>`).join("");
  const usado = (n) => enlaceN.filter((k) => ed.enlace[k] === n).map((k) => ctLG(ENLACE_CT[k][0]))
    .concat(USOS_CT.filter(([k]) => ed.uso[k] === n).map(([, l]) => ctLG(l)));
  const propio = (n) => { const t = (st.tonos || []).find((x) => x.nombre === n); return !t || t.propio; };
  const tarjeta = (n) => {
    const segs = ed.tonos[n], u = usado(n), en = ENLACE_CT[n];
    const sucioN = S.tonosSucio.has(n), abierto = sucioN || S.ctAbierto.has(n);
    const notaOrig = ((st.tonos || []).find((x) => x.nombre === n) || {}).nota || "";
    const nota = n in S.ctNotas ? S.ctNotas[n] : notaOrig;
    return `<div class="ct-card${S.tonosSucio.has(n) ? " sucio" : ""}${en ? " ct-enl" : ""}" data-ct="${esc(n)}" translate="no">
        <div class="ct-head">${en ? `<div><b>${esc(ctLG(en[0]))}</b> <code>${esc(n)}</code><small class="muted ct-desc">${esc(ctLG(en[1]))}</small></div>` : `<b>${esc(n)}</b>${nota ? ` <span class="muted ct-nota">${esc(nota)}</span>` : ""}`}${u.length ? `<span class="chip ok">${esc(u.join(" · "))}</span>` : ""}${propio(n) || en ? "" : `<span class="chip" title="${LG("Viene de la plantilla de ASL; al cambiarlo se guarda en tu sección", "Comes from the ASL template; changing it saves it in your section")}">${LG("plantilla", "template")}</span>`}
          <span class="ct-acc"><button type="button" class="btn sm" data-ctplay="${esc(n)}" ${segs ? "" : "disabled"}>▶ ${LG("Escuchar", "Listen")}</button>
          ${segs && !sucioN ? `<button type="button" class="btn sm ghost" data-ctabrir="${esc(n)}" aria-expanded="${abierto}">${abierto ? `▴ ${LG("Cerrar", "Close")}` : `✎ ${LG("Editar", "Edit")}`}</button>` : ""}
          ${!en && propio(n) && !u.length && (st.tonos || []).some((x) => x.nombre === n) ? `<button type="button" class="btn sm ghost" data-ctdel="${esc(n)}" title="${LG("Borrar", "Delete")}">🗑</button>` : ""}
          ${!(st.tonos || []).some((x) => x.nombre === n) ? `<button type="button" class="btn sm ghost" data-ctdel="${esc(n)}" title="${LG("Quitar", "Remove")}">✕</button>` : ""}</span></div>
        ${segs && !abierto ? `<div class="muted ct-res">${esc(ctResumen(segs))}</div>` : ""}
        ${abierto ? `<label class="ct-nombre"><span class="muted">${LG("Nombre", "Name")}</span><input type="text" data-ctnota="${esc(n)}" value="${esc(nota)}" maxlength="40" placeholder="${LG("Opcional, por ejemplo NEXTEL", "Optional, e.g. NEXTEL")}"></label>` : ""}
        ${segs && !abierto ? "" : segs ? `<div class="ct-segs"><div class="ct-seg ct-segh"><span>${LG("Tono 1 (Hz)", "Tone 1 (Hz)")}</span><span>${LG("Tono 2 (Hz)", "Tone 2 (Hz)")}</span><span>ms</span><span>${LG("Volumen", "Volume")}</span><span></span></div>
          ${segs.map((x, i) => `<div class="ct-seg">${x.map((v, j) => `<input type="number" inputmode="numeric" data-ctv="${i}:${j}" value="${v}" min="0" max="${[4000, 4000, 5000, 16384][j]}" step="${j === 3 ? 256 : j === 2 ? 10 : 1}">`).join("")}
            <button type="button" class="btn sm ghost" data-ctsegdel="${i}" ${segs.length < 2 ? "disabled" : ""} title="${LG("Quitar pitido", "Remove beep")}">✕</button></div>`).join("")}
          <div class="row gap wrap"><button type="button" class="btn sm" data-ctsegadd="tono">＋ ${LG("Pitido", "Beep")}</button><button type="button" class="btn sm" data-ctsegadd="pausa">＋ ${LG("Pausa", "Pause")}</button>
            ${segs[0] && !segs[0][0] && !segs[0][1] ? "" : `<button type="button" class="btn sm" data-ctsegadd="inicio" title="${LG("Si el tono no se oye porque el transmisor o los radios tardan en abrir", "If the tone isn't heard because the transmitter or the radios take a moment to open")}">＋ ${LG("Silencio al inicio", "Leading silence")}</button>`}
            <span class="muted ct-res">${esc(ctResumen(segs))}</span></div></div>`
          : `<p class="muted">${LG("Es un archivo de sonido", "It's a sound file")}: <code>${esc(((st.tonos || []).find((x) => x.nombre === n) || {}).valor)}</code></p>`}
      </div>`;
  };
  /* Cada parámetro: arriba su nombre y cómo está en rpt.conf (y de qué sección sale), abajo qué hace y qué
     valores acepta, y al final el control. Lo que no está escrito muestra lo que usa app_rpt de fábrica. */
  const IN = st.interruptores || {}, ei = ed.inter || {}, TI = st.tiempos || {};
  const origen = (r, cambiado, fab) => {
    if (cambiado) return LG(`cambiado: se escribe en [${esc(r.seccion || st.nodo)}] al guardar`, `changed: written to [${esc(r.seccion || st.nodo)}] on save`);
    if (r.de && r.propio) return LG(`escrito en [${esc(r.de)}]`, `set in [${esc(r.de)}]`);
    if (r.de) return LG(`de la plantilla [${esc(r.de)}]`, `from template [${esc(r.de)}]`);
    return fab == null || fab === "" ? LG("no está escrito", "not set") : LG(`no está escrito · de fábrica: ${esc(fab)}`, `not set · default: ${esc(fab)}`);
  };
  const param = (k, titulo, desc, valores, enArchivo, orig, cambiado, ctl) => `<div class="ct-param${cambiado ? " ct-cambiado" : ""}">
      <div class="ct-p-head"><b>${titulo}</b><span class="ct-p-val"><code translate="no"${ENLACE_CT[k] && (((st.tonos || []).find((x) => x.nombre === k) || {}).valor) ? ` title="${esc(k)} = ${esc(((st.tonos || []).find((x) => x.nombre === k) || {}).valor)}"` : ""}>${esc(k)} = ${enArchivo === "" || enArchivo == null ? "—" : esc(enArchivo)}</code><small class="muted">${orig}</small></span></div>
      <p class="ct-p-desc">${desc}</p>${valores ? `<p class="ct-p-vals muted">${valores}</p>` : ""}
      <div class="ct-p-ctl">${ctl}</div></div>`;
  const inVal = (k) => (ei[k] != null ? ei[k] : (IN[k] || {}).fabrica);          // lo que vale (lo de fábrica si no está escrito)
  const inCambio = (k) => ei[k] !== IN[k].valor;
  const inFila = (k, t, h, vals, ctl) => IN[k] ? param(k, t, h, vals, IN[k].texto, origen(IN[k], inCambio(k), IN[k].fabrica), inCambio(k), ctl) : "";
  const inSel = (k, ops) => `<select data-ctinter="${k}">${ops.map(([v, l]) => `<option value="${v}" ${inVal(k) === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  const inNum = (k) => `<label class="ct-ms"><input type="number" data-ctinter="${k}" value="${ei[k] == null ? "" : ei[k]}" placeholder="${IN[k].fabrica == null ? "" : IN[k].fabrica}" min="${IN[k].min}" max="${IN[k].max}" step="1"> dB</label>`;
  const rango = (k, u) => IN[k] ? LG(`En ${u}, de ${IN[k].min} a ${IN[k].max}.`, `In ${u}, from ${IN[k].min} to ${IN[k].max}.`) : "";
  const ctApagado = inVal("nounkeyct") === 1;
  const tarjetaInter = `<div class="bk-card"><h4>${LG("Encender / apagar", "On / off")}</h4>
    ${IN.duplex ? `<p class="${inVal("duplex") === 0 ? "radio-aviso" : "muted ct-ayuda"}">${inVal("duplex") === 0 ? "⚠ " + LG("Con el tipo de nodo 0 no hay tonos de cortesía ni cola.", "With node type 0 there are no courtesy tones or hang time.") + " " : ""}${LG("Tipo de nodo", "Node type")}: <code translate="no">duplex = ${esc(inVal("duplex"))}</code> · ${esc(duplexTxt(inVal("duplex")))} — <a href="#" data-irset="nodo">${LG("se cambia en Ajustes → Nodo", "change it in Settings → Node")}</a></p>` : ""}
    ${inFila("nounkeyct", LG("Tono de cortesía", "Courtesy tone"),
      LG("El tono que da el nodo cuando sueltas el PTT en el radio: el de «Sin enlaces» y los de enlazado. Apagado, esos no suenan y no hay pausa. El de «Al soltar alguien que llega por un enlace» sigue sonando.", "The tone the node gives when you release the PTT on the radio: «Not linked» and the linked ones. Off: those don't play and there's no pause. The «When someone on a link unkeys» one still plays."),
      LG("0 = encendido · 1 = apagado", "0 = on · 1 = off"),
      inSel("nounkeyct", [[0, LG("Encendido", "On")], [1, LG("Apagado", "Off")]]))}
    ${inFila("telemdefault", LG("Telemetría", "Telemetry"),
      LG("Los mensajes de voz y sonidos del nodo: «connected / disconnected», estado de enlaces, respuestas a comandos DTMF. La identificación (ID) no se apaga con esto. Los comandos de control 33 a 36 la cambian mientras Asterisk está corriendo, sin tocar rpt.conf.", "The node's voice messages and sounds: «connected / disconnected», link status, answers to DTMF commands. The station ID is not turned off by this. Control commands 33 to 36 change it while Asterisk is running, without touching rpt.conf."),
      LG("0 = apagada · 1 = encendida · 2 = solo un rato después de un comando", "0 = off · 1 = on · 2 = only for a while after a command"),
      inSel("telemdefault", [[1, LG("Encendida", "On")], [0, LG("Apagada", "Off")], [2, LG("Solo un rato después de un comando", "Only for a while after a command")]]))}
    ${inFila("holdofftelem", LG("Esperar a que nadie hable", "Wait until nobody is talking"),
      LG("La telemetría espera a que no haya señal en el radio ni en los enlaces, para no salir encima de alguien.", "Telemetry waits until there's no signal on the radio or the links, so it doesn't play over someone."),
      LG("0 = no · 1 = sí", "0 = no · 1 = yes"),
      inSel("holdofftelem", [[0, LG("No", "No")], [1, LG("Sí", "Yes")]]))}
    ${inFila("telemnomdb", LG("Volumen de la telemetría", "Telemetry volume"),
      LG("Qué tan fuerte salen los mensajes y sonidos del nodo. 0 = como viene la grabación; negativo = más bajo.", "How loud the node's messages and sounds are. 0 = as recorded; negative = lower."),
      rango("telemnomdb", "dB"), inNum("telemnomdb"))}
    ${inFila("telemduckdb", LG("Cuánto baja mientras alguien habla", "How much it drops while someone talks"),
      LG("Si la telemetría sale mientras alguien habla, se oye así de más baja para no tapar la voz. Siempre negativo.", "If telemetry plays while someone talks, it's this much lower so it doesn't cover the voice. Always negative."),
      rango("telemduckdb", "dB"), inNum("telemduckdb"))}
    ${ctApagado && (ed.uso || {}).linkunkeyct ? `<p class="radio-aviso">⚠ ${LG("Con el tono de cortesía apagado no suenan «Sin enlaces» ni los de enlazado. El de «Al soltar alguien que llega por un enlace» sí suena: para quitarlo, elige «— ninguno —» en ese caso.", "With the courtesy tone off, «Not linked» and the linked ones don't play. The «When someone on a link unkeys» one still does: to remove it, choose «— none —» for that case.")}</p>` : ""}
    <p class="muted ct-ayuda">${LG("También el anuncio de conexión de ASL depende de la telemetría (Ajustes → Avisos de conexión).", "ASL's connection announcement also depends on telemetry (Settings → Connection notices).")}</p></div>`;
  const tiCambio = (k) => ed.tiempos[k] !== TI[k].valor;
  const tarjetaTiempos = tiempos.length ? `<div class="bk-card"><h4>${LG("Tiempos", "Timing")}</h4>${tiempos.map((k) => param(k, esc(TIEMPO_TXT[k][0]), esc(TIEMPO_TXT[k][1]),
      LG(`En milisegundos, de ${TI[k].min} a ${TI[k].max}.`, `In milliseconds, from ${TI[k].min} to ${TI[k].max}.`),
      TI[k].valor, origen(TI[k], tiCambio(k), TI[k].fabrica), tiCambio(k),
      `<label class="ct-ms"><input type="number" inputmode="numeric" data-cttiempo="${k}" value="${ed.tiempos[k] == null ? "" : ed.tiempos[k]}" placeholder="${TI[k].fabrica == null ? "" : TI[k].fabrica}" min="${TI[k].min}" max="${TI[k].max}" step="50"> ms</label>`)).join("")}</div>` : "";
  const sinTono = LG("sin tono", "no tone");
  const tarjetaUso = `<div class="bk-card"><h4>${LG("Qué tono se usa en cada caso", "Which tone is used in each case")}</h4>
      ${enlaceN.map((k) => {
        const sel = ed.enlace[k] || "", orig = ((st.tonos || []).find((x) => x.nombre === k) || {});
        const cambiado = S.tonosSucio.has(k), ct0 = (S.tonosEnlace0 || {})[k];
        const propio0 = ct0 === "", archivo = propio0 && !orig.segmentos, fab = !!orig.fabrica;
        return param(k, esc(ctLG(ENLACE_CT[k][0])), esc(ctLG(ENLACE_CT[k][1])), "", ct0 === "-" || (fab && !ct0) ? "" : ct0 || (archivo ? LG("archivo de sonido", "sound file") : LG("propio", "own")),
          origen({ de: orig.de, propio: orig.propio, seccion: st.seccion_telemetria }, cambiado, fab ? ctResumen(orig.segmentos) : sinTono), cambiado,
          `<select data-ctenlace="${k}" translate="no"><option value="-" ${sel === "-" ? "selected" : ""}>${LG("— ninguno —", "— none —")}</option>${propio0 ? `<option value="" ${sel === "" ? "selected" : ""}>${archivo ? LG("Propio · archivo de sonido", "Own · sound file") : fab ? LG("De fábrica (app_rpt) · abajo, en Tonos disponibles", "Default (app_rpt) · below, in Available tones") : LG("Propio · abajo, en Tonos disponibles", "Own · below, in Available tones")}</option>` : ""}${nombres.filter((n) => ed.tonos[n]).map((n) =>
            `<option value="${esc(n)}" ${n === sel ? "selected" : ""}>${esc(n)}${esc(ctNombre(n))}</option>`).join("")}</select>
          <button type="button" class="btn sm" data-ctplay="${k}" ${ed.tonos[k] && ed.tonos[k].length ? "" : "disabled"} title="${LG("Escuchar", "Listen")}">▶</button>`);
      }).join("")}
      ${USOS_CT.map(([k, l, h]) => {
        const u = (st.uso || {})[k] || {}, cambiado = ed.uso[k] !== (u.valor || "");
        return param(k, esc(ctLG(l)), esc(ctLG(h)), k === "linkunkeyct" ? LG("No se apaga con «Tono de cortesía»: para que no suene, elige «— ninguno —».", "Not turned off by «Courtesy tone»: to silence it, choose «— none —».") : "", u.valor, origen({ de: u.de, propio: u.propio, seccion: st.nodo }, cambiado, sinTono), cambiado,
          `<select data-ctuso="${k}" translate="no">${opts(ed.uso[k])}</select>
          <button type="button" class="btn sm" data-ctplay="${esc(ed.uso[k])}" ${ed.uso[k] && ed.tonos[ed.uso[k]] ? "" : "disabled"} title="${LG("Escuchar", "Listen")}">▶</button>`);
      }).join("")}
    </div>`;
  const nk0 = IN.nounkeyct ? (IN.nounkeyct.valor != null ? IN.nounkeyct.valor : IN.nounkeyct.fabrica) : 0;
  const lk0 = (((st.uso || {}).linkunkeyct) || {}).valor || "";
  const silRadio = nk0 === 1, silEnl = !lk0, silTodos = silRadio && silEnl;
  const silTxt = silTodos ? `🔇 ${LG("Todos silenciados", "All silenced")}` : silRadio || silEnl ? `◐ ${LG("Algunos apagados", "Some off")}` : `🔔 ${LG("Encendidos", "On")}`;
  const silDet = silTodos ? LG("No suena el de tu radio (nounkeyct = 1) ni el de los enlaces (linkunkeyct vacío).", "Neither your radio's tone (nounkeyct = 1) nor the links' tone (linkunkeyct empty) plays.")
    : silRadio ? LG(`El de tu radio está apagado; el de cuando suelta alguien que llega por un enlace sigue sonando (${lk0}).`, `Your radio's tone is off; the one when someone on a link unkeys still plays (${lk0}).`)
    : silEnl ? LG("El de los enlaces está apagado; el de tu radio sigue sonando.", "The links' tone is off; your radio's tone still plays.")
    : LG(`Suenan el de tu radio y el de los enlaces (${lk0}).`, `Your radio's tone and the links' tone (${lk0}) play.`);
  const tarjetaSil = `<div class="bk-card ct-silencio"><div class="ct-sil">
      <div><b>${LG("Tonos de cortesía", "Courtesy tones")}: ${silTxt}</b><small class="muted">${esc(silDet)}</small></div>
      <button type="button" class="btn ${silTodos ? "" : "primary"}" id="btnCtSilencio" data-apagar="${silTodos ? 0 : 1}">${silTodos ? `🔔 ${LG("Regresar los tonos", "Bring tones back")}` : `🔇 ${LG("Silenciar todos", "Silence all")}`}</button></div></div>`;
  box.innerHTML = aviso + tarjetaSil + tarjetaInter + tarjetaTiempos + tarjetaUso + `
    <h4 class="bk-sub">${LG("Tonos disponibles", "Available tones")}</h4>
    <div class="ct-lista">${enlaceN.filter((k) => ed.enlace[k] === "" && ed.tonos[k]).map(tarjeta).join("")}${nombres.map(tarjeta).join("")}</div>
    <p class="muted ct-ayuda">${LG("Frecuencia 0 = silencio. Con dos frecuencias suenan juntas (como DTMF). Volumen normal: 2048.", "Frequency 0 = silence. With two frequencies they sound together (like DTMF). Normal volume: 2048.")}</p>
    <div class="row gap wrap"><button type="button" class="btn" id="btnCtNuevo">＋ ${LG("Nuevo tono", "New tone")}</button>
      <button type="button" class="btn primary" id="btnCtGuardar" ${sucio ? "" : "disabled"}>${LG("Guardar en rpt.conf", "Save to rpt.conf")}</button>
      <span class="muted" id="ctSucioTxt">${sucio ? LG("Cambios sin guardar", "Unsaved changes") : ""}</span></div>`;
}
function tonosHaySucio() {
  const st = S.tonosSt || {}, ed = S.tonosEd || {};
  return !!(S.tonosSucio.size || USOS_CT.some(([k]) => ed.uso[k] !== (((st.uso || {})[k] || {}).valor || "")) || ed.borrar.length
    || Object.keys(ed.tiempos || {}).some((k) => ed.tiempos[k] !== st.tiempos[k].valor)
    || Object.keys(ed.inter || {}).some((k) => ed.inter[k] !== st.interruptores[k].valor)
    || ctNotasCambiadas().length);
}
/* Mientras se escribe: solo el botón y el aviso, sin redibujar (redibujar quita el cursor del campo) */
function tonosBarra() {
  const sucio = tonosHaySucio(), b = $("#btnCtGuardar"), t = $("#ctSucioTxt");
  if (b) b.disabled = !sucio;
  if (t) t.textContent = sucio ? LG("Cambios sin guardar", "Unsaved changes") : "";
  for (const n of S.tonosSucio) { const c = document.querySelector(`#tonosBox [data-ct="${n}"]`); if (c) c.classList.add("sucio"); }
}
/* Al salir de un campo para pulsar un botón no se redibuja: si no, el botón cambia bajo el dedo y el clic se pierde */
const ctSoloCambios = (ed, st) => Object.fromEntries(Object.entries(ed || {}).filter(([k, v]) => v != null && v !== ((st || {})[k] || {}).valor));
const ctRender = () => (S.pulsando ? tonosBarra() : renderTonos());
document.addEventListener("click", async (e) => {
  if (!e.target.closest("#tonosBox")) return;
  const ed = S.tonosEd;
  const card = e.target.closest("[data-ct]"), n = card && card.dataset.ct;
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.ctplay !== undefined) return tonoTocar(ed.tonos[b.dataset.ctplay]);
  if (b.dataset.ctabrir !== undefined) {
    const k = b.dataset.ctabrir;
    if (S.ctAbierto.has(k)) S.ctAbierto.delete(k); else S.ctAbierto.add(k);
    return renderTonos();
  }
  if (b.dataset.ctsegdel !== undefined) { ed.tonos[n].splice(+b.dataset.ctsegdel, 1); ctTocado(n); return renderTonos(); }
  if (b.dataset.ctsegadd) {
    if (ed.tonos[n].length >= 12) return toast(LG("Máximo 12 pitidos por tono", "At most 12 beeps per tone"), true);
    if (b.dataset.ctsegadd === "inicio") ed.tonos[n].unshift([0, 0, 250, 0]);
    else ed.tonos[n].push(b.dataset.ctsegadd === "pausa" ? [0, 0, 50, 0] : [1000, 0, 100, 2048]);
    ctTocado(n); return renderTonos();
  }
  if (b.dataset.ctdel) {
    const esNuevo = !(S.tonosSt.tonos || []).some((x) => x.nombre === b.dataset.ctdel);
    if (esNuevo) { delete ed.tonos[b.dataset.ctdel]; S.tonosSucio.delete(b.dataset.ctdel); }
    else if (await confirmBox(LG(`¿Borrar ${b.dataset.ctdel} de rpt.conf?`, `Delete ${b.dataset.ctdel} from rpt.conf?`), LG("Borrar", "Delete"))) { ed.borrar.push(b.dataset.ctdel); S.tonosSucio.delete(b.dataset.ctdel); }
    return renderTonos();
  }
  if (b.id === "btnCtNuevo") return ctNuevo([[1000, 0, 100, 2048]], "");
  if (b.id === "btnCtGuardar") {
    const tonos = {};
    for (const nn of S.tonosSucio) if (ed.tonos[nn]) tonos[nn] = ed.tonos[nn];
    busy(b, true, LG("Guardando…", "Saving…"));
    try {
      await api("api/tonos", { method: "PUT", json: { tonos, uso: ed.uso, borrar: ed.borrar, tiempos: ctSoloCambios(ed.tiempos, S.tonosSt.tiempos), interruptores: ctSoloCambios(ed.inter, S.tonosSt.interruptores), notas: Object.fromEntries(ctNotasCambiadas().map((n) => [n, S.ctNotas[n]])) } });
      toast(LG("Guardado en rpt.conf", "Saved to rpt.conf")); loadTonos();
    } catch (err) { toast(err.message, true); busy(b, false); }
    return;
  }
  if (b.id === "btnTonosAplicar") {
    if (!(await confirmBox(LG("Se va a reiniciar Asterisk para aplicar los tonos. Los enlaces se cortan unos segundos y se reconectan solos. Si el nodo no vuelve, se regresa la configuración anterior. ¿Continuar?",
      "Asterisk will restart to apply the tones. Links drop for a few seconds and reconnect by themselves. If the node doesn't come back, the previous configuration is restored. Continue?"), LG("Reiniciar Asterisk", "Restart Asterisk")))) return;
    try { await api("api/tonos/aplicar", { method: "POST" }); } catch (err) { return toast(err.message, true); }
    loadTonos();
  }
});
document.addEventListener("change", (e) => {
  if (!e.target.closest("#tonosBox")) return;
  const ed = S.tonosEd, t = e.target;
  if (t.dataset.ctuso) { ed.uso[t.dataset.ctuso] = t.value; return renderTonos(); }
  if (t.dataset.ctinter) {
    const r = S.tonosSt.interruptores[t.dataset.ctinter];
    ed.inter[t.dataset.ctinter] = t.value === "" ? r.valor : Math.max(r.min, Math.min(r.max, Math.round(+t.value || 0)));
    return t.tagName === "SELECT" ? renderTonos() : ctRender();
  }
  if (t.dataset.cttiempo) {
    const r = S.tonosSt.tiempos[t.dataset.cttiempo];
    ed.tiempos[t.dataset.cttiempo] = t.value === "" ? r.valor : Math.max(r.min, Math.min(r.max, Math.round(+t.value || 0)));
    return ctRender();
  }
  if (t.dataset.ctnota !== undefined) {
    S.ctNotas[t.dataset.ctnota] = t.value.replace(/;/g, " ").split(/\s+/).filter(Boolean).join(" ").slice(0, 40);
    return ctRender();
  }
  if (t.dataset.ctenlace) {
    const k = t.dataset.ctenlace;
    const orig = (S.tonosSt.tonos || []).find((x) => x.nombre === k) || {};
    if (t.value === "-") { ed.enlace[k] = "-"; ed.tonos[k] = []; S.tonosSucio.add(k); return renderTonos(); }
    if (!t.value) {     // regresar al tono propio que tenía
      ed.enlace[k] = ""; ed.tonos[k] = orig.segmentos ? orig.segmentos.map((x) => x.slice()) : null; S.tonosSucio.delete(k);
      return renderTonos();
    }
    if (!ed.tonos[t.value]) return;
    ed.enlace[k] = t.value;
    ed.tonos[k] = ed.tonos[t.value].map((x) => x.slice());
    S.tonosSucio.add(k); return renderTonos();
  }
  if (t.dataset.ctv) {
    const n = t.closest("[data-ct]").dataset.ct, [i, j] = t.dataset.ctv.split(":").map(Number);
    const max = [4000, 4000, 5000, 16384][j], min = j === 2 ? 10 : 0;
    ed.tonos[n][i][j] = Math.max(min, Math.min(max, Math.round(+t.value || 0)));
    ctTocado(n); ctRender();
  }
});
/* Mientras se escribe en un campo de Tonos se guarda el valor y se habilita «Guardar» (antes había que dar Enter) */
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.closest || !t.closest("#tonosBox") || t.tagName !== "INPUT" || t.value === "") return;
  const ed = S.tonosEd;
  if (t.dataset.ctv) {
    const n = t.closest("[data-ct]").dataset.ct, [i, j] = t.dataset.ctv.split(":").map(Number);
    const max = [4000, 4000, 5000, 16384][j], min = j === 2 ? 10 : 0;
    ed.tonos[n][i][j] = Math.max(min, Math.min(max, Math.round(+t.value || 0)));
    ctTocado(n);
    const r = t.closest("[data-ct]").querySelector(".ct-segs .ct-res"); if (r) r.textContent = ctResumen(ed.tonos[n]);
  } else if (t.dataset.cttiempo) {
    const r = S.tonosSt.tiempos[t.dataset.cttiempo];
    ed.tiempos[t.dataset.cttiempo] = Math.max(r.min, Math.min(r.max, Math.round(+t.value || 0)));
  } else if (t.dataset.ctinter) {
    const r = S.tonosSt.interruptores[t.dataset.ctinter];
    ed.inter[t.dataset.ctinter] = Math.max(r.min, Math.min(r.max, Math.round(+t.value || 0)));
  } else if (t.dataset.ctnota !== undefined) {
    S.ctNotas[t.dataset.ctnota] = t.value.replace(/;/g, " ").split(/\s+/).filter(Boolean).join(" ").slice(0, 40);
  } else return;
  tonosBarra();
});
/* Se está pulsando un botón de Tonos o Radio: el «change» del campo que se deja no redibuja */
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest || !e.target.closest("#tonosBox button, #radioBox button")) return;
  S.pulsando = true;
  setTimeout(() => { S.pulsando = false; }, 800);
}, true);

/* ── Radio: interfaz SimpleUSB (simpleusb.conf) ──────────────────────────── */
const RADIO_NIVELES = [
  ["rxmixerset", () => LG("Nivel de recepción", "Receive level"), () => LG("Cuánto audio del radio entra al nodo. Si la gente te oye bajo, súbelo; si se oye saturado, bájalo.", "How much audio from the radio goes into the node. If people hear you low, raise it; if it sounds distorted, lower it.")],
  ["txmixaset", () => LG("Nivel de transmisión (canal A)", "Transmit level (channel A)"), () => LG("Cuánto audio manda el nodo al radio por el canal izquierdo.", "How much audio the node sends to the radio on the left channel.")],
  ["txmixbset", () => LG("Nivel de transmisión (canal B)", "Transmit level (channel B)"), () => LG("El canal derecho. Casi todas las interfaces usan solo uno de los dos.", "The right channel. Most interfaces use only one of the two.")]];
const RADIO_ORIGEN = {
  carrierfrom: [() => LG("Detección de portadora (COS)", "Carrier detect (COS)"), () => LG("Cómo sabe el nodo que el radio está recibiendo.", "How the node knows the radio is receiving.")],
  ctcssfrom: [() => LG("Detección de tono (CTCSS)", "Tone detect (CTCSS)"), () => LG("Si el radio avisa por un cable aparte que trae el subtono correcto.", "Whether the radio signals on a separate line that the right subtone is present.")] };
const RADIO_OPC = {
  no: () => LG("no — no usar", "no — don't use"),
  usb: () => LG("usb — activo en alto", "usb — active high"),
  usbinvert: () => LG("usbinvert — activo en bajo (invertido)", "usbinvert — active low (inverted)") };
const RADIO_SINO = [
  ["invertptt", () => LG("PTT invertido", "Inverted PTT"), () => LG("Apagado: el radio transmite cuando la línea va a tierra (lo normal). Encendido: transmite cuando la línea queda abierta.", "Off: the radio transmits when the line goes to ground (normal). On: it transmits when the line is open.")],
  ["rxboost", () => LG("Refuerzo de recepción (+20 dB)", "Receive boost (+20 dB)"), () => LG("Quita el atenuador de 20 dB. Úsalo solo si la salida de audio del radio es muy baja.", "Removes the 20 dB attenuator. Use it only if the radio's audio output is very low.")],
  ["plfilter", () => LG("Filtro de subtono (PL)", "Subtone filter (PL)"), () => LG("Quita el subtono del audio recibido para que no se oiga el zumbido.", "Removes the subtone from received audio so the hum isn't heard.")],
  ["deemphasis", () => LG("De-énfasis en recepción", "Receive de-emphasis"), () => LG("Solo si el audio sale del discriminador del radio (sonido muy agudo).", "Only if the audio comes from the radio's discriminator (very bright sound).")],
  ["preemphasis", () => LG("Pre-énfasis en transmisión", "Transmit pre-emphasis"), () => LG("Solo si el audio entra directo al modulador del radio, sin pasar por su micrófono.", "Only if the audio goes straight into the radio's modulator, bypassing its mic input.")]];
const RADIO_RET = [
  ["rxondelay", () => LG("Espera antes de aceptar la recepción", "Wait before accepting receive"), () => LG("Cuánto tiene que durar la señal antes de que el nodo la tome. Sirve en nodos simplex para evitar el «ping-pong»; en repetidores déjalo en 0.", "How long a signal must last before the node takes it. Useful on simplex nodes to avoid «ping-pong»; leave it at 0 on repeaters.")],
  ["txoffdelay", () => LG("Espera después de transmitir", "Wait after transmitting"), () => LG("Cuánto tiempo después de soltar el transmisor se ignora la recepción. Útil si el nodo está detrás de un repetidor con cola.", "How long after unkeying the transmitter the receiver is ignored. Useful if the node is behind a repeater with hang time.")]];
const RADIO_VER = { devstr: ["Dispositivo USB", "USB device"], serial: ["Número de serie", "Serial number"], eeprom: ["EEPROM", "EEPROM"],
  hdwtype: ["Tipo de interfaz", "Interface type"], clipledgpio: ["LED de saturación", "Clip LED"], legacyaudioscaling: ["Escala de audio antigua", "Legacy audio scaling"] };
const RADIO_RIESGO = ["carrierfrom", "ctcssfrom", "invertptt"];

async function loadRadio() {
  const box = $("#radioBox");
  let st;
  try { st = await api("api/radio"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  S.radioSt = st;
  S.radioEd = {};
  for (const [k, v] of Object.entries(st.valores || {})) if (!(k in RADIO_VER)) S.radioEd[k] = v.normal;
  renderRadio();
}
function radioSucios() {
  const st = S.radioSt, ed = S.radioEd;
  return Object.keys(ed).filter((k) => ed[k] !== st.valores[k].normal);
}
function renderRadio() {
  const box = $("#radioBox"), st = S.radioSt, ed = S.radioEd;
  if (!st.disponible) { box.innerHTML = `<p class="muted">${esc(st.motivo || "")}</p>`; return; }
  const dis = st.editable ? "" : "disabled";
  const sucios = radioSucios();
  const de = (k) => { const v = st.valores[k]; return v.propio ? "" : `<small class="muted">${v.de ? LG(`de la plantilla [${esc(v.de)}]`, `from template [${esc(v.de)}]`) : LG("valor de fábrica", "driver default")}</small>`; };
  const recien = new Set(S.radioHecho && S.radioHecho.hechos ? S.radioHecho.hechos.map((x) => x.k) : []);
  const fila = (k, t, h, ctl) => `<div class="ct-uso${sucios.includes(k) ? " radio-sucio" : ""}${recien.has(k) && !sucios.includes(k) ? " radio-hecho" : ""}"><div><b>${esc(t())}</b> <code translate="no">${k}</code><small class="muted">${esc(h())}</small>${de(k)}</div>${ctl}</div>`;
  const avisoDup = st.duplex !== "" && +st.duplex >= 2 && (ed.rxondelay > 0 || ed.txoffdelay > 0)
    ? `<p class="radio-aviso">⚠ ${LG(`El nodo tiene duplex = ${esc(st.duplex)} en rpt.conf (repetidor). Estas esperas son para nodos simplex; en un repetidor pueden cortar el principio de cada transmisión.`, `The node has duplex = ${esc(st.duplex)} in rpt.conf (repeater). These waits are for simplex nodes; on a repeater they can clip the start of every transmission.`)}</p>` : "";
  const sino = (k) => `<label class="ct-ms"><input type="checkbox" data-radio="${k}" ${ed[k] ? "checked" : ""} ${dis}> ${k === "invertptt"
    ? (ed[k] ? LG("abierto para transmitir", "open to transmit") : LG("a tierra para transmitir", "ground to transmit")) : (ed[k] ? LG("sí", "yes") : "no")}</label><span></span>`;
  const h = S.radioHecho, hora = h ? `${pad2(h.t.getHours())}:${pad2(h.t.getMinutes())}` : "";
  const hecho = !h ? "" : h.error
    ? `<div class="upd-box new"><b>❌ ${hora} · ${esc(h.error)}</b></div>`
    : `<div class="upd-box"><b>✅ ${LG(`Aplicado en vivo y guardado en simpleusb.conf a las ${hora}`, `Applied live and saved to simpleusb.conf at ${hora}`)}</b>
        <ul class="radio-hechos">${h.hechos.map((x) => `<li><code translate="no">${x.k}</code>: ${esc(radioTxt(x.k, x.antes))} → <b>${esc(radioTxt(x.k, x.ahora))}</b></li>`).join("")}</ul>
        <div class="muted" style="font-size:.84rem">${LG("Ya está funcionando: no hace falta reiniciar Asterisk. Si no te gusta, usa «Deshacer el último cambio».", "It's already working: no need to restart Asterisk. If you don't like it, use «Undo last change».")}</div></div>`;
  box.innerHTML = hecho + `
    ${st.editable ? "" : `<div class="upd-box new"><b>ℹ ${esc(st.motivo_editar || "")}</b></div>`}
    <p class="muted ct-ayuda">${LG("Interfaz", "Interface")} <code translate="no">[${esc(st.dispositivo)}]</code> · rxchannel <code translate="no">${esc(st.rxchannel)}</code></p>
    <div class="bk-card"><h4>${LG("1 · Niveles de audio", "1 · Audio levels")}</h4>
      ${RADIO_NIVELES.map(([k, t, h]) => fila(k, t, h, `<input type="range" min="0" max="999" step="1" value="${ed[k]}" data-radio="${k}" ${dis}>
        <input type="number" inputmode="numeric" class="radio-num" min="0" max="999" value="${ed[k]}" data-radio="${k}" ${dis}>`)).join("")}
      <p class="muted ct-ayuda">${LG("De 0 a 999. Muévelos de poco en poco (20 a 50) y pide un reporte de audio después de cada cambio.", "From 0 to 999. Move them a little at a time (20 to 50) and ask for an audio report after each change.")}</p>
    </div>
    <div class="bk-card"><h4>${LG("2 · Cómo detecta la señal y el PTT", "2 · Signal detect and PTT")}</h4>
      ${Object.entries(RADIO_ORIGEN).map(([k, [t, h]]) => {
        const opc = (st.opciones || {})[k] || [], fuera = opc.includes(ed[k]) ? "" : `<option value="${esc(ed[k])}" selected disabled>${esc(ed[k])}</option>`;
        return fila(k, t, h, `<select data-radio="${k}" translate="no" ${dis}>${fuera}${opc.map((o) => `<option value="${o}" ${o === ed[k] ? "selected" : ""}>${esc(RADIO_OPC[o] ? RADIO_OPC[o]() : o)}</option>`).join("")}</select><span></span>`);
      }).join("")}
      ${fila("invertptt", RADIO_SINO[0][1], RADIO_SINO[0][2], sino("invertptt"))}
      <p class="radio-aviso">⚠ ${LG("Si aquí algo queda mal, el nodo puede quedarse sordo o transmitiendo sin parar. Cámbialo estando junto al radio.", "If something here is wrong, the node can go deaf or keep transmitting. Change it while you're next to the radio.")}</p>
    </div>
    <div class="bk-card"><h4>${LG("3 · Filtros y esperas", "3 · Filters and waits")}</h4>
      ${RADIO_SINO.slice(1).map(([k, t, h]) => fila(k, t, h, sino(k))).join("")}
      ${RADIO_RET.map(([k, t, h]) => fila(k, t, h, `<label class="ct-ms"><input type="number" inputmode="numeric" data-radio="${k}" value="${ed[k] * 20}" min="0" max="${st.max_cuadros * 20}" step="20" ${dis}> ms</label>
        <small class="muted">${ed[k]} ${LG("cuadros de 20 ms", "20 ms frames")}</small>`)).join("")}
      ${avisoDup}
    </div>
    <div class="bk-card"><h4>${LG("4 · Solo para ver", "4 · View only")}</h4>
      <div class="radio-ver">${Object.keys(RADIO_VER).map((k) => `<div><span class="muted">${esc(LG(...RADIO_VER[k]))} <code translate="no">${k}</code></span><code translate="no">${esc(st.valores[k].valor || "—")}</code></div>`).join("")}
        <div><span class="muted">duplex <code translate="no">rpt.conf</code></span><code translate="no">${esc(st.duplex || "—")}</code></div></div>
      <p class="muted ct-ayuda">${LG("Estos se dejan como están: con un valor equivocado el nodo deja de encontrar la interfaz. Si devstr y serial están vacíos, ASL3 la busca solo.", "These stay as they are: with a wrong value the node stops finding the interface. If devstr and serial are empty, ASL3 finds it by itself.")}</p>
      ${st.editable ? `<button type="button" class="btn sm" id="btnRadioCargado">${LG("Ver lo que tiene cargado Asterisk", "See what Asterisk has loaded")}</button><pre class="radio-pre hidden" id="radioCargado"></pre>` : ""}
    </div>
    ${st.editable ? `<div class="row gap wrap">
      <button type="button" class="btn primary" id="btnRadioGuardar" ${sucios.length ? "" : "disabled"}>${LG("Aplicar y guardar", "Apply and save")}</button>
      ${sucios.length ? `<button type="button" class="btn ghost" id="btnRadioDescartar">${LG("Descartar", "Discard")}</button>` : ""}<span class="muted" id="radioSucioTxt">${sucios.length ? `${LG("Sin aplicar", "Not applied")}: ${sucios.map(esc).join(", ")}` : ""}</span>
      ${!sucios.length && S.radioAntes ? `<button type="button" class="btn ghost" id="btnRadioDeshacer">↶ ${LG("Deshacer el último cambio", "Undo last change")}</button>` : ""}</div>` : ""}`;
}
const radioTxt = (k, v) => RADIO_RET.some(([x]) => x === k) ? `${v * 20} ms` : typeof v === "boolean" ? (v ? LG("sí", "yes") : "no") : String(v);
async function radioMandar(cambios, b, msg) {
  busy(b, true, LG("Aplicando…", "Applying…"));
  const previo = {};
  for (const k of Object.keys(cambios)) previo[k] = S.radioSt.valores[k].normal;
  try {
    const r = await api("api/radio", { method: "PUT", json: { cambios } });
    S.radioAntes = r.antes && Object.keys(r.antes).length ? r.antes : null;
    const hechos = (r.cambiados || []).map((k) => ({ k, antes: previo[k], ahora: r.valores[k].normal }));
    S.radioHecho = hechos.length ? { t: new Date(), hechos } : null;
    if (!hechos.length) toast(LG("No había nada que cambiar", "Nothing to change"));
    else toast(msg);
  } catch (err) { S.radioHecho = { t: new Date(), error: err.message }; toast(err.message, true); }
  loadRadio();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("#radioBox button");
  if (!b) return;
  const st = S.radioSt, ed = S.radioEd;
  if (b.id === "btnRadioDescartar") { for (const k of Object.keys(ed)) ed[k] = st.valores[k].normal; return renderRadio(); }
  if (b.id === "btnRadioGuardar") {
    const sucios = radioSucios(), cambios = {};
    for (const k of sucios) cambios[k] = ed[k];
    const riesgo = sucios.filter((k) => RADIO_RIESGO.includes(k));
    if (riesgo.length && !(await confirmBox(LG(`Vas a cambiar ${riesgo.join(", ")}. Si queda mal, el nodo puede quedarse sordo o transmitiendo sin parar. ¿Estás junto al radio para revisarlo?`,
      `You're about to change ${riesgo.join(", ")}. If it's wrong, the node can go deaf or keep transmitting. Are you next to the radio to check it?`), LG("Sí, aplicar", "Yes, apply")))) return;
    return radioMandar(cambios, b, LG("Aplicado y guardado en simpleusb.conf", "Applied and saved to simpleusb.conf"));
  }
  if (b.id === "btnRadioDeshacer") {
    const antes = S.radioAntes; S.radioAntes = null;
    return radioMandar(antes, b, LG("Se regresaron los valores anteriores", "Previous values restored"));
  }
  if (b.id === "btnRadioCargado") {
    const pre = $("#radioCargado");
    busy(b, true, LG("Preguntando…", "Asking…"));
    try { const r = await api("api/radio/cargado"); pre.textContent = r.texto || "—"; pre.classList.remove("hidden"); }
    catch (err) { toast(err.message, true); }
    busy(b, false);
  }
});
function radioValor(k, v) {
  return RADIO_RET.some(([x]) => x === k) ? Math.max(0, Math.min(S.radioSt.max_cuadros, Math.round((+v || 0) / 20)))
    : Math.max(0, Math.min(999, Math.round(+v || 0)));
}
/* Mientras se escribe o se mueve la barra: guardar el valor y habilitar «Aplicar y guardar» sin redibujar */
function radioBarra() {
  const sucios = radioSucios(), b = $("#btnRadioGuardar"), t = $("#radioSucioTxt");
  if (b) b.disabled = !sucios.length;
  if (t) t.textContent = sucios.length ? `${LG("Sin aplicar", "Not applied")}: ${sucios.join(", ")}` : "";
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.closest || !t.closest("#radioBox") || !t.dataset.radio || t.tagName !== "INPUT" || t.type === "checkbox") return;
  if (t.type === "range") {
    const n = t.parentElement.querySelector(`input[type=number][data-radio="${t.dataset.radio}"]`);
    if (n) n.value = t.value;
  } else if (t.value === "") return;
  S.radioEd[t.dataset.radio] = radioValor(t.dataset.radio, t.value);
  radioBarra();
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!t.closest || !t.closest("#radioBox") || !t.dataset.radio) return;
  const k = t.dataset.radio, ed = S.radioEd;
  if (t.type === "checkbox") ed[k] = t.checked;
  else if (t.tagName === "SELECT") ed[k] = t.value;
  else ed[k] = radioValor(k, t.value);
  if (S.pulsando && t.tagName === "INPUT") return radioBarra();
  renderRadio();
});

const fmtTs = (ts) => {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/* ── Telegram ────────────────────────────────────────────────────────────── */
$("#btnTgChats").onclick = async () => {
  const f = $("#setForm"), b = $("#btnTgChats"); busy(b, true, "Buscando…");
  try {
    const r = await api("api/avisos/chats", { method: "POST", json: { token: f.tg_token.value.trim() } });
    const box = $("#tgChats");
    $("#tgChatsMsg").textContent = r.chats.length ? `Bot ${r.bot}: elige el chat` : `Bot ${r.bot}: todavía no hay mensajes. Escríbele algo al bot y vuelve a buscar.`;
    box.classList.toggle("hidden", !r.chats.length);
    box.innerHTML = r.chats.map((c) => `<div class="srow"><div class="sinfo"><b>${esc(c.nombre)}</b><small>${esc(c.tipo)} · ${esc(c.id)}</small></div>
      <button type="button" class="btn sm" data-chat="${esc(c.id)}">Usar este</button></div>`).join("");
  } catch (e) { $("#tgChatsMsg").textContent = "❌ " + e.message; }
  finally { busy(b, false); }
};
$("#tgChats").onclick = (e) => {
  const b = e.target.closest("[data-chat]"); if (!b) return;
  $("#setForm").tg_chat.value = b.dataset.chat; $("#tgChats").classList.add("hidden");
  $("#tgChatsMsg").textContent = "Listo. Guarda los ajustes.";
};
$("#btnTgTest").onclick = async () => {
  const f = $("#setForm"), b = $("#btnTgTest"); busy(b, true, "Enviando…");
  $("#tgTestMsg").textContent = "";
  try {
    await api("api/avisos/probar", { method: "POST", json: {
      token: f.tg_token.value.trim(), chat: f.tg_chat.value.trim() } });
    $("#tgTestMsg").textContent = "✅ Enviado: revisa Telegram";
  } catch (e) { $("#tgTestMsg").textContent = "❌ " + e.message; }
  finally { busy(b, false); }
};

/* ── Arranque ────────────────────────────────────────────────────────────── */
(async () => {
  try {
    const me = await (await fetch("api/me", { credentials: "same-origin" })).json();
    if (me.station) {
      document.title = "ASLSCAN · " + me.station;
      $("#loginStation").textContent = me.station; $("#loginStation").classList.remove("hidden");
    }
    applyLogo(me.logo);
    if (me.version) $("#loginVer").textContent = "ASLSCAN v" + me.version;
    me.auth ? start() : showLogin();
  } catch { showLogin(); }
})();

/* ── Programación → Anuncios ─────────────────────────────────────────────────
   Anuncios cortos que el nodo transmite solo. El audio subido o grabado se
   convierte aquí, en el navegador, a WAV 8 kHz mono (lo que lee Asterisk). */
const AN_DIAS = () => LG("L M X J V S D", "Mo Tu We Th Fr Sa Su").split(" ");
const AN_DIAS_LARGO = () => LG("Lun Mar Mié Jue Vie Sáb Dom", "Mon Tue Wed Thu Fri Sat Sun").split(" ");
const AN_VAR_EN = { "{hora}": "Current time (HH:MM)", "{dia}": "Day of the week", "{fecha}": "Date (dd/mm/yyyy)",
  "{fecha_larga}": "Date in words (2 de noviembre de 2026)", "{saludo}": "Buenos días / buenas tardes / buenas noches (by time of day)",
  "{despedida}": "Buen día / buena tarde / buena noche (by time of day)", "{nodo}": "Node number",
  "{son_las}": "The time in words: «son las 3 y media de la tarde» / «es la una de la tarde»",
  "{temperatura}": "Current temperature (22 grados)", "{sensacion}": "Feels-like temperature (20 grados)",
  "{condicion}": "Sky conditions (cielo parcialmente nublado)", "{humedad}": "Relative humidity (45 por ciento)",
  "{viento}": "Wind (15 kilómetros por hora del noreste / en calma)", "{racha}": "Highest wind gust (35 kilómetros por hora)",
  "{presion}": "Pressure (1013 hectopascales)", "{pronostico}": "Today's forecast (tomorrow's after 4 pm)",
  "{lugar}": "Place name (Settings → Weather)" };
/* Plantillas para un anuncio nuevo (lo que se transmite va en español, como el resto de las variables) */
const AN_PLANTILLAS = [
  { id: "hora", icono: "🕐", es: "Hora", en: "Time", nombre: "Hora", texto: "{saludo}. {son_las}.", modo: "cada", cada_min: 30, desde_h: "07:00", hasta_h: "22:00" },
  { id: "hora_clima", icono: "🕐", es: "Hora y temperatura", en: "Time and temperature", clima: true, nombre: "Hora y temperatura",
    texto: "{saludo}. {son_las}. En {lugar} tenemos {temperatura}.", modo: "cada", cada_min: 30, desde_h: "07:00", hasta_h: "22:00" },
  { id: "clima", icono: "🌤", es: "Reporte del clima", en: "Weather report", clima: true, nombre: "Reporte del clima",
    texto: "{saludo}. Reporte del clima en {lugar}: {condicion}. Temperatura de {temperatura}, sensación térmica de {sensacion}. Humedad del {humedad}. Viento {viento}. {pronostico}",
    modo: "cada", cada_min: 60, desde_h: "07:47", hasta_h: "21:47" },
];
const anDetalle = (t) => LG(t, String(t || "").replace(/^manual · /, "manual · ").replace(/^alerta · /, "alert · ").replace(/^DTMF · /, "DTMF · ").replace("solo este nodo", "this node only").replace("nodo y enlaces", "node and links")
  .replace(/^El canal estuvo ocupado (\d+) min$/, "The channel was busy for $1 min").replace(/^En pausa: /, "Paused: ")
  .replace(/^Los anuncios solo salen en nodos AllStar.*$/, "Announcements only go out on AllStar nodes with a node number (Settings → Node)")
  .replace(/^Falta el audio del anuncio.*$/, "The announcement's audio is missing; edit it and save it again"));
const puedeAnunciar = () => S.me && (S.me.rol === "admin" || S.me.rol === "operador");
async function loadProg() {
  clearTimeout(S.anT);
  progSub(S.progSub);
  if (S.progSub === "alertas") return loadAlertas();
  if (S.progSub === "biblioteca") return loadBiblioteca();
  try { S.an = await api("api/anuncios"); renderAnuncios(); }
  catch (e) { $("#anList").innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  // Mientras se ve la pestaña: el estado (esperando canal / al aire) y el próximo se refrescan solos
  const ocupado = S.an && S.an.emisor && (S.an.emisor.actual || S.an.emisor.en_cola.length);
  S.anT = setTimeout(() => { if (S.tab === "prog" && !document.hidden) loadProg(); }, ocupado ? 3000 : 20000);
}
const anFecha = (s) => { const [d, h] = (s || "").split(" "); if (!d) return ""; const [y, m, dd] = d.split("-"); return `${dd}/${m}/${y}${h ? " " + h : ""}`; };
const anMinutos = (desde, hasta) => Math.round((new Date(hasta.replace(" ", "T")) - new Date(desde.replace(" ", "T"))) / 60000);
function anDiasTxt(d) {
  if (d === "0123456") return LG("Todos los días", "Every day");
  if (d === "01234") return LG("Lun a Vie", "Mon to Fri");
  if (d === "56") return LG("Sáb y Dom", "Sat and Sun");
  return d.split("").map((i) => AN_DIAS_LARGO()[+i]).join(", ");
}
/* Por dónde sale: RF (el radio de este nodo) siempre; Net (los nodos enlazados) solo con destino «red» */
const anVia = (a) => {
  // En «A estas horas» cada hora tiene su destino: Net puede ser «siempre», «solo a ciertas horas» o «nunca»
  const rojas = a.modo === "horas" ? a.horas.filter((x) => x.red).map((x) => x.h) : null;
  const net = rojas ? rojas.length > 0 : a.destino === "red";
  const solo = rojas && net && rojas.length < a.horas.length;
  return `<span class="via rf on" title="${LG("Sale por el radio de este nodo", "Goes out on this node's radio")}">📻 RF</span>` +
    `<span class="via net ${net ? "on" : ""}" title="${net ? LG("También sale a los nodos enlazados", "Also goes out to the linked nodes") : LG("No sale a los nodos enlazados", "Doesn't go out to the linked nodes")}">🌐 Net${solo ? " " + LG("solo", "only") + " " + rojas.join(", ") : ""}</span>`;
};
const anHoraTxt = (x) => x.h + (x.red ? " 🌐" : "");
const anY = (l) => l.length < 2 ? l.join("") : l.slice(0, -1).join(", ") + LG(" y ", " and ") + l[l.length - 1];
function anCuandoTxt(a) {
  let t;
  if (a.modo === "una") t = LG("Una vez", "Once") + " · " + anFecha(a.una_vez);
  else if (a.modo === "cada") {
    const m = a.cada_min, c = m % 60 === 0 ? `${m / 60} h` : `${m} min`;
    t = anDiasTxt(a.dias) + " · " + LG(`Cada ${c} de ${a.desde_h} a ${a.hasta_h}`, `Every ${c} from ${a.desde_h} to ${a.hasta_h}`);
  } else if (a.modo === "evento") {
    const m = anY(a.antes.map(String));
    return LG(`${m} min antes de «${a.evento_nombre || "evento borrado"}»`, `${m} min before «${a.evento_nombre || "deleted event"}»`);
  } else t = anDiasTxt(a.dias) + " · " + anY(a.horas.map(anHoraTxt));
  if (a.vig_desde || a.vig_hasta) t += " · " + (a.vig_desde && a.vig_hasta ? LG(`del ${anFecha(a.vig_desde)} al ${anFecha(a.vig_hasta)}`, `from ${anFecha(a.vig_desde)} to ${anFecha(a.vig_hasta)}`)
    : a.vig_desde ? LG("desde el ", "from ") + anFecha(a.vig_desde) : LG("hasta el ", "until ") + anFecha(a.vig_hasta));
  return t;
}
function renderAnuncios() {
  pzCargar();
  const d = S.an, lst = d.anuncios, puede = puedeAnunciar(), act = (d.emisor || {}).actual;
  $("#btnNewAnuncio").classList.toggle("hidden", !puede || !d.asl || S.progSub !== "anuncios");
  $("#anCnt").textContent = lst.length || "";
  let aviso = !d.asl ? `<div class="note warn">${LG("Los anuncios salen al aire solo en nodos AllStar (ASL). Este nodo no es ASL o no tiene número de nodo en Ajustes → Nodo.", "Announcements only go on air on AllStar (ASL) nodes. This node isn't ASL or has no node number in Settings → Node.")}</div>`
    : !d.voz.lista ? `<div class="note warn">${LG("La voz no está configurada", "The voice isn't set up")} (${esc(d.voz.nombre || "")}). ${isAdmin() ? LG("Revisa Ajustes → Voz. Mientras, puedes subir o grabar el audio.", "Check Settings → Voice. Meanwhile you can upload or record the audio.") : LG("Pídele al administrador que la configure; mientras, puedes subir o grabar el audio.", "Ask the administrator to set it up; meanwhile you can upload or record the audio.")}</div>` : "";
  if ((d.otros || []).length) {
    const QUE = { hora: LG("anuncia la hora", "announces the time"), clima: LG("anuncia el clima", "announces the weather"), audio: LG("reproduce audios", "plays audio") };
    aviso += `<details class="note an-otros"><summary>ⓘ ${LG("Otros programas también hablan en este nodo", "Other programs also talk on this node")}: ${[...new Set(d.otros.map((o) => QUE[o.que]))].join(", ")}</summary>
      <p class="muted">${LG("Si programas aquí lo mismo (por ejemplo la hora) se oirá dos veces, y sus audios no esperan a que el canal esté libre. Para dejarlo solo en ASLSCAN, quita esas líneas de su crontab. ASLSCAN no las toca.", "If you schedule the same thing here (the time, for example) it will be heard twice, and their audio doesn't wait for a clear channel. To leave it only in ASLSCAN, remove those lines from their crontab. ASLSCAN doesn't touch them.")}</p>
      <ul>${d.otros.map((o) => `<li><b>${esc(QUE[o.que])}</b> · <code translate="no">${esc(o.donde)}</code><br><small class="muted" translate="no">${esc(o.detalle)}</small></li>`).join("")}</ul></details>`;
  }
  // Solo se redibuja si cambió (se refresca cada pocos segundos y cerraría el aviso abierto)
  if (S.anAvisoHtml !== aviso) { $("#anAviso").innerHTML = aviso; S.anAvisoHtml = aviso; }
  const sig = d.siguiente;
  $("#anNext").innerHTML = act ? `<div class="an-next live"><span class="lbl">${act.estado === "al_aire" ? "📡 " + LG("Al aire", "On air") : "⏳ " + LG("Esperando a que se libere el canal", "Waiting for the channel to clear")}</span><b translate="no">${esc(act.nombre)}</b></div>`
    : sig ? `<div class="an-next"><span class="lbl">${LG("Próximo", "Next")}</span><b translate="no">📢 ${esc(sig.nombre)}</b><span>${anFecha(sig.cuando)} · ${LG("en", "in")} ${fmtLeft(anMinutos(d.ahora, sig.cuando) * 60)} · ${sig.red ? "📻 RF + 🌐 Net" : "📻 RF"}</span></div>` : "";
  if (!lst.length) {
    $("#anList").innerHTML = `<p class="empty">${LG("Todavía no hay anuncios.", "No announcements yet.")}${puede && d.asl ? " " + LG("Crea el primero con «＋ Nuevo anuncio».", "Create the first one with «＋ New announcement».") : ""}</p>`;
  } else $("#anList").innerHTML = lst.map((a) => {
    const enCola = act && act.id === a.id ? act.estado : (d.emisor.en_cola || []).includes(a.id) ? "cola" : "";
    const ult = a.ultimo ? `${LG("Último", "Last")}: ${anFecha(a.ultimo)} ${{ ok: "✓", saltado: "⚠ " + LG("saltado (canal ocupado)", "skipped (channel busy)"), vacio: "○ " + LG("sin contenido", "no content"), error: "✗ " + LG("error", "error") }[a.ultimo_estado] || ""}` : LG("Todavía no ha salido", "Hasn't gone out yet");
    return `<div class="card an-card ${a.activo ? "" : "off"} ${enCola ? "live" : ""}">
      <div class="an-top"><h3 translate="no">📢 ${esc(a.nombre)}</h3>
        ${puede ? `<label class="switch" title="${a.activo ? LG("Activo: clic para pausarlo", "Active: click to pause it") : LG("Pausado: clic para activarlo", "Paused: click to activate it")}"><input type="checkbox" data-anon="${a.id}" ${a.activo ? "checked" : ""}><span></span></label>`
          : `<span class="chip ${a.activo ? "ok" : ""}">${a.activo ? LG("Activo", "Active") : LG("Pausado", "Paused")}</span>`}</div>
      <div class="an-via">${anVia(a)}${a.dtmf ? ` <span class="chip" title="${LG("Se dispara marcando este código", "Dialing this code plays it")}">☎ *${esc(a.dtmf)}</span>` : ""}</div>
      <div class="an-que">${a.tipo === "url" ? `🌐 <span translate="no" title="${esc(a.url)}">${esc(String(a.url || "").replace(/^https:\/\//, "").slice(0, 70))}</span> <span class="an-dur">${a.url_falla === "saltar" ? LG("sin respaldo", "no fallback") : LG("con respaldo", "with fallback")}</span>` : a.tipo === "tts" ? `🗣 <span translate="no">«${esc(a.texto.length > 140 ? a.texto.slice(0, 140) + "…" : a.texto)}»</span>` : `🎵 <span translate="no">${esc(a.archivo_nombre || "audio.wav")}</span>`}<span class="an-dur">${fmt(a.duracion)}</span></div>
      ${anVozDe(a) ? `<div class="meta">🎙 ${LG("Voz", "Voice")}: <span translate="no">${esc(anVozNombre(anVozDe(a)))}</span></div>` : ""}
      <div class="meta">${esc(anCuandoTxt(a))}</div>
      <div class="meta">${enCola === "al_aire" ? "📡 " + LG("Al aire ahora", "On air now") : enCola ? "⏳ " + LG("Esperando canal libre", "Waiting for a clear channel")
        : a.activo && a.proximo ? LG("Próximo", "Next") + ": " + anFecha(a.proximo) + (a.proximo_red ? " · 📻🌐 RF + Net" : " · 📻 RF") : a.activo ? LG("Sin próximos turnos", "No upcoming slots") : ""}${a.creado_por ? ` · <span class="muted">${LG("creado por", "created by")} ${esc(a.creado_por)}</span>` : ""}</div>
      <div class="meta muted">${ult}</div>
      <div class="actions">
        ${a.tipo === "url" ? "" : `<button type="button" class="btn sm ro" data-anplay="${a.id}" data-v="${esc(a.modificado)}">▶ ${LG("Escuchar", "Listen")}</button>`}
        <a class="btn sm ro ${a.tipo === "url" ? "hidden" : ""}" href="api/anuncios/${a.id}/descargar" download title="${LG("Descargar el audio (WAV 8 kHz, el que sale al aire)", "Download the audio (8 kHz WAV, what goes on air)")}">⬇</a>
        ${puede && d.asl ? `<button type="button" class="btn sm danger-soft" data-anaire="${a.id}" ${enCola ? "disabled" : ""}>📡 ${LG("Transmitir ahora", "Transmit now")}</button>` : ""}
        ${puede ? `<button type="button" class="btn sm" data-anedit="${a.id}">✏️ ${LG("Editar", "Edit")}</button>
          <button type="button" class="btn sm ghost" data-andel="${a.id}" title="${LG("Borrar", "Delete")}">🗑</button>` : ""}
      </div></div>`;
  }).join("");
  const log = d.bitacora || [];
  $("#anLogWrap").classList.toggle("hidden", !log.length);
  $("#anLog").innerHTML = log.map((l) => `<div class="an-log-row ${esc(l.estado)}"><span class="when">${anFecha(l.cuando)}</span>
    <b translate="no">${esc(l.nombre)}</b><span>${{ ok: "✓ " + LG("Salió", "Went out"), saltado: "⚠ " + LG("Saltado", "Skipped"), vacio: "○ " + LG("Sin contenido", "No content"), error: "✗ Error" }[l.estado] || esc(l.estado)}</span>
    <small class="muted">${esc(anDetalle(l.detalle || ""))}</small></div>`).join("");
}
let anAudio = null;
$("#anList").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.anplay) {
    if (anAudio && !anAudio.paused && anAudio.dataset.id === b.dataset.anplay) { anAudio.pause(); b.textContent = "▶ " + LG("Escuchar", "Listen"); return; }
    if (anAudio) anAudio.pause();
    $$("#anList [data-anplay]").forEach((x) => (x.textContent = "▶ " + LG("Escuchar", "Listen")));
    anAudio = new Audio(`api/anuncios/${b.dataset.anplay}/audio?v=${encodeURIComponent(b.dataset.v)}`);
    anAudio.dataset.id = b.dataset.anplay;
    anAudio.onended = () => (b.textContent = "▶ " + LG("Escuchar", "Listen"));
    b.textContent = "⏸ " + LG("Detener", "Stop");
    anAudio.play().catch((err) => { toast(err.message, true); b.textContent = "▶ " + LG("Escuchar", "Listen"); });
    return;
  }
  const id = +(b.dataset.anaire || b.dataset.anedit || b.dataset.andel);
  const a = (S.an.anuncios || []).find((x) => x.id === id); if (!a) return;
  if (b.dataset.anedit) return anuncioEditor(a);
  if (b.dataset.andel) {
    if (!(await confirmBox(LG(`¿Borrar el anuncio «${a.nombre}»? No se puede deshacer.`, `Delete the announcement «${a.nombre}»? This can't be undone.`), LG("Borrar", "Delete")))) return;
    await run(() => api("api/anuncios/" + id, { method: "DELETE" }), LG("Anuncio borrado", "Announcement deleted")).catch(() => {});
    return loadProg();
  }
  if (b.dataset.anaire) {
    const destino = await anElegirVia(a);
    if (!destino) return;
    await run(() => api(`api/anuncios/${id}/ahora`, { method: "POST", json: { destino } }), LG("En camino al aire", "On its way to air")).catch(() => {});
    return loadProg();
  }
});
$("#anList").addEventListener("change", async (e) => {
  const t = e.target.closest("[data-anon]"); if (!t) return;
  try { await run(() => api(`api/anuncios/${t.dataset.anon}/activo`, { method: "POST", json: { activo: t.checked } }), t.checked ? LG("Anuncio activado", "Announcement activated") : LG("Anuncio pausado", "Announcement paused")); }
  catch { t.checked = !t.checked; }
  loadProg();
});
$("#btnNewAnuncio").onclick = () => anuncioEditor(null);
/* «Transmitir ahora»: por dónde sale esta vez (marcado el destino de siempre del anuncio) */
function anElegirVia(a) {
  return new Promise((res) => {
    const red = a.destino === "red";
    openModal(LG("Transmitir ahora", "Transmit now"), `<p translate="no"><b>📢 ${esc(a.nombre)}</b></p>
      <p class="muted">${LG("¿Por dónde sale esta vez? Si alguien está hablando, espera a que se libere el canal.", "Where should it go out this time? If someone is talking, it waits for the channel to clear.")}</p>
      <div class="an-elegir">
        <button type="button" class="btn ${red ? "" : "primary"}" data-via="local"><span class="via rf on">📻 RF</span> ${LG("Solo este nodo", "This node only")}</button>
        <button type="button" class="btn ${red ? "primary" : ""}" data-via="red"><span class="via rf on">📻 RF</span><span class="via net on">🌐 Net</span> ${LG("Este nodo y los enlazados", "This node and the linked ones")}</button>
      </div>
      <div class="modal-actions"><button type="button" class="btn" id="anViaNo">${LG("Cancelar", "Cancel")}</button></div>`);
    $("#modalBody").onclick = (e) => {
      const b = e.target.closest("[data-via]"), no = e.target.closest("#anViaNo");
      if (!b && !no) return;
      $("#modalBody").onclick = null; closeModal(); res(b ? b.dataset.via : null);
    };
  });
}

/* Audio del navegador → WAV 8 kHz mono 16 bits, con el pico a -1 dB */
async function aWav8k(blob, nombre) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !window.OfflineAudioContext) throw new Error(LG("Este navegador no puede convertir audio", "This browser can't convert audio"));
  let buf;
  try { const ctx = new Ctx(); buf = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close && ctx.close(); }
  catch { throw new Error(LG("No pude leer ese audio. Prueba con MP3, WAV, M4A u OGG.", "Couldn't read that audio. Try MP3, WAV, M4A or OGG.")); }
  const RATE = 8000, len = Math.max(1, Math.ceil(buf.duration * RATE));
  const off = new OfflineAudioContext(1, len, RATE);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  let pico = 0; for (let i = 0; i < pcm.length; i++) pico = Math.max(pico, Math.abs(pcm[i]));
  const g = pico > 0.001 ? Math.min(8, 0.89 / pico) : 1;
  const dv = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, RATE, true);
  dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const v = Math.max(-1, Math.min(1, pcm[i] * g)); dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
  return { file: new File([dv.buffer], (nombre || "anuncio").replace(/\.[^.]+$/, "") + ".wav", { type: "audio/wav" }), dur: buf.duration };
}

function anuncioEditor(a, base) {
  const d = S.an, nuevo = !a;
  a = a || { nombre: "", tipo: d.voz.lista ? "tts" : "audio", texto: "", dias: "0123456", modo: "horas", horas: [{ h: "09:00", red: false }], antes: [15, 5], evento_id: 0, cada_min: 60,
    desde_h: "08:00", hasta_h: "22:00", una_vez: "", vig_desde: "", vig_hasta: "", destino: "local", activo: true };
  if (base) Object.assign(a, { nombre: base.nombre, tipo: base.tipo, texto: base.texto || "", voz: base.voz || "",
    archivo_nombre: base.archivo_nombre || "", duracion: base.duracion || 0 });
  const ed = { tipo: a.tipo, horas: a.horas.map((x) => ({ h: x.h, red: !!x.red })), antes: (a.antes || []).slice(), archivo: null, archivoNombre: a.archivo_nombre || "", dur: a.duracion || 0 };
  const puedeGrabar = !!(window.isSecureContext && navigator.mediaDevices && window.MediaRecorder);
  const chip = ([v, t]) => `<button type="button" class="chip" data-anvar="${esc(v)}" title="${esc(LG(t, AN_VAR_EN[v] || t))}" translate="no">${esc(v)}</button>`;
  const vars = (d.voz.variables || []).map(chip).join("");
  const climaListo = !!(d.clima && d.clima.listo);
  const varsClima = (d.voz.variables_clima || []).map(chip).join("");
  const plantillas = nuevo ? `<div class="an-plant"><span class="muted">${LG("Empezar con", "Start from")}:</span> ${AN_PLANTILLAS.map((p) => `<button type="button" class="chip" data-plant="${p.id}" ${p.clima && !climaListo ? "disabled" : ""} title="${p.clima && !climaListo ? esc(LG("Primero pon tu ubicación en Ajustes → Clima", "First set your location in Settings → Weather")) : ""}">${p.icono} ${esc(LG(p.es, p.en))}</button>`).join("")}</div>` : "";
  openModal(nuevo ? LG("Nuevo anuncio", "New announcement") : LG("Editar anuncio", "Edit announcement"), `<form id="anForm" class="an-form" autocomplete="off">
    ${plantillas}
    <label>${LG("Nombre", "Name")}<input name="nombre" maxlength="80" required value="${esc(a.nombre)}" placeholder="${LG("Red de los martes", "Tuesday net")}"></label>
    <div class="an-sec"><b>${LG("Qué dice", "What it says")}</b>
      <div class="seg" id="anTipo">
        <button type="button" data-tipo="tts">🗣 ${LG("Texto → voz", "Text → voice")}</button>
        <button type="button" data-tipo="audio">🎵 ${LG("Subir audio", "Upload audio")}</button>
        ${isAdmin() || a.tipo === "url" ? `<button type="button" data-tipo="url" title="${LG("El texto se baja de una dirección justo antes de salir", "The text is downloaded from an address right before it goes out")}">🌐 ${LG("Desde una dirección", "From an address")}</button>` : ""}
        ${puedeGrabar ? `<button type="button" data-tipo="grabar">🎙 ${LG("Grabar aquí", "Record here")}</button>` : ""}
      </div>
      <div data-pane="url" class="hidden an-url">
        <label>${LG("Dirección del texto", "Text address")}<input name="url" type="url" maxlength="500" value="${esc(a.url || "")}" placeholder="https://…/pronostico.txt" spellcheck="false" autocapitalize="off" ${isAdmin() ? "" : "readonly title=\"" + LG("Solo un administrador cambia la dirección", "Only an administrator changes the address") + "\""}></label>
        <small class="muted an-hint">ⓘ ${LG(`Texto plano por https. Se baja justo antes de salir, ya con el canal libre, y le aplica las variables y el diccionario. Si el servidor responde 204, o la cabecera X-HAMNA-Vence ya pasó, ese día no sale (no es error). Si dura más de ${d.max_seg} s se divide en tramos, solo entre párrafos (separados por un renglón en blanco), con una pausa entre ellos para que el TOT vuelva a empezar.`,
          `Plain text over https. It's downloaded right before it goes out, with the channel already clear, and gets the variables and the dictionary. If the server answers 204, or the X-HAMNA-Vence header has passed, it doesn't go out that day (not an error). If it's longer than ${d.max_seg} s it's split into parts, only between paragraphs (separated by a blank line), with a pause between them so the TOT starts over.`)}</small>
        <label>${LG("Si la dirección falla", "If the address fails")}<select name="url_falla"><option value="respaldo">${LG("Decir el texto de respaldo (abajo)", "Say the fallback text (below)")}</option><option value="saltar">${LG("No transmitir (queda en la bitácora)", "Don't transmit (it's logged)")}</option></select></label>
        ${isAdmin() ? `<div class="row gap wrap"><button type="button" class="btn sm" id="anUrlProbar">🔎 ${LG("Probar la dirección", "Test the address")}</button><button type="button" class="btn sm" id="anUrlOir">▶ ${LG("Probar con voz", "Test with voice")}</button></div>` : ""}
        <div id="anUrlRes" class="an-urlres hidden"></div>
        <b class="an-resp-tit">${LG("Texto de respaldo", "Fallback text")}</b>
      </div>
      <div data-pane="tts url"><textarea name="texto" rows="3" maxlength="${d.max_chars || 2000}" placeholder="${LG("Les recordamos que hoy martes a las 21:00 tenemos la red…", "Remember that tonight at 9 pm we have the net…")}">${esc(a.texto)}</textarea>
        <div class="row gap wrap an-txtbar"><label class="btn sm ghost" style="margin:0" title="${LG("Llena el texto con un archivo .txt de tu equipo", "Fill the text from a .txt file on your computer")}">📄 ${LG("Cargar .txt", "Load .txt")}<input type="file" id="anTxt" accept=".txt,text/plain" hidden></label>
          <small class="muted" id="anCuenta"></small></div>
        <div class="an-dic hidden" id="anDic"></div>
        <div class="an-vars"><span class="muted">${LG("Variables", "Variables")}:</span> ${vars}</div>
        <div class="an-vars an-vars-clima"><span class="muted">🌤 ${LG("Clima", "Weather")}:</span> ${climaListo ? varsClima : `<span class="muted">${LG("pon tu ubicación en Ajustes → Clima para usarlas", "set your location in Settings → Weather to use them")}</span>`}</div>
        <div class="hz-box" id="anHz"></div>
        ${d.voz.motor === "azure" ? `<details class="an-vozsel" id="anVozSel" ${anVozDe(a) ? "open" : ""}><summary>🎙 ${LG("Voz", "Voice")}: <span id="anVozRes"></span></summary>
          <div class="grid2"><label>${LG("Voz", "Voice")}<select id="anVozV"><option value="">${LG("La de Ajustes", "The one in Settings")}</option></select></label>
            <label>${LG("Estilo", "Style")}<select id="anVozE"><option value="general">general</option></select></label>
            <label>${LG("Velocidad (%)", "Speed (%)")}<input id="anVozR" type="number" min="50" max="200"></label>
            <label>${LG("Tono (Hz)", "Pitch (Hz)")}<input id="anVozP" type="number" min="-50" max="50"></label></div>
          <small class="muted">${LG("Solo para este anuncio. Si un día esa voz falla, sale con la de Ajustes y queda anotado en la bitácora.", "Only for this announcement. If that voice ever fails, it goes out with the one in Settings and it's noted in the log.")}</small></details>` : ""}
        <div class="row gap wrap"><button type="button" class="btn sm" id="anVozPlay">▶ ${LG("Escuchar", "Listen")}</button><span class="muted" id="anVozMsg">${esc(d.voz.nombre || "")}${d.voz.lista ? "" : " · ⚠ " + LG("sin configurar", "not set up")}</span></div></div>
      <div data-pane="audio" class="hidden"><label class="btn sm" style="margin:0">📁 ${LG("Elegir archivo", "Choose file")}<input type="file" id="anFile" accept="audio/*" hidden></label>
        <span class="muted" id="anFileMsg">${ed.archivoNombre ? esc(ed.archivoNombre) + " · " + fmt(ed.dur) : LG("MP3, WAV, M4A u OGG", "MP3, WAV, M4A or OGG")}</span></div>
      <div data-pane="grabar" class="hidden"><button type="button" class="btn sm" id="anRec">⏺ ${LG("Grabar", "Record")}</button> <span class="muted" id="anRecMsg">${LG("Habla cerca del micrófono", "Speak close to the microphone")}</span></div>
      <audio id="anPrev" controls class="hidden"></audio>
      <small class="muted">${LG(`Máximo ${d.max_seg} s.`, `${d.max_seg} s maximum.`)}${puedeGrabar ? "" : " " + LG("Para grabar desde aquí la página debe abrirse con https.", "To record here the page must be opened over https.")}</small>
    </div>
    <div class="an-sec"><b>${LG("Cuándo", "When")}</b>
      <div class="seg" id="anModo">
        <button type="button" data-modo="horas">${LG("A estas horas", "At these times")}</button>
        <button type="button" data-modo="cada">${LG("Cada cierto tiempo", "Every so often")}</button>
        <button type="button" data-modo="una">${LG("Una sola vez", "Just once")}</button>
        ${d.eventos ? `<button type="button" data-modo="evento">${LG("Antes de un evento", "Before an event")}</button>` : ""}
      </div>
      <div class="an-dias" data-ver="horas cada">${AN_DIAS().map((t, i) => `<button type="button" data-dia="${i}" class="${a.dias.includes(String(i)) ? "on" : ""}">${t}</button>`).join("")}
        <button type="button" class="btn sm ghost" data-diasrap="0123456">${LG("Todos", "All")}</button><button type="button" class="btn sm ghost" data-diasrap="01234">${LG("Lun–Vie", "Mon–Fri")}</button></div>
      <div data-ver="horas"><div class="an-horas" id="anHoras"></div>
        <div class="row gap"><input type="time" id="anHoraNueva" value="12:00"><button type="button" class="btn sm" id="anHoraAdd">＋ ${LG("Hora", "Time")}</button></div>
        <small class="muted an-hint">ⓘ ${LG("📻 RF siempre va. Marca 🌐 Net en las horas que también deban salir a los nodos enlazados.", "📻 RF always goes. Check 🌐 Net on the times that should also go out to the linked nodes.")}</small></div>
      ${d.eventos ? `<div data-ver="evento" class="an-ev">
        <label>${LG("Evento", "Event")}<select name="evento_id"><option value="">— ${LG("Elige el evento", "Choose the event")} —</option>${d.eventos.map((e) => `<option value="${e.id}" ${+a.evento_id === e.id ? "selected" : ""}>${esc(e.nombre)}${e.programado ? "" : " · " + LG("sin programar", "not scheduled")}</option>`).join("")}</select></label>
        <div class="an-horas" id="anAntes"></div>
        <div class="row gap"><input type="number" id="anAntesNuevo" min="1" max="720" value="10"> ${LG("min antes", "min before")} <button type="button" class="btn sm" id="anAntesAdd">＋</button></div>
        <small class="muted an-hint">ⓘ ${LG("Sigue al evento: si cambias su hora, su zona horaria o lo pausas, el anuncio se mueve o se pausa solo.", "It follows the event: if you change its time or time zone, or pause it, the announcement moves or pauses with it.")}</small>
      </div>` : ""}
      <div data-ver="cada" class="row gap wrap an-cada">${LG("Cada", "Every")} <select name="cada_min">${[15, 30, 60, 90, 120, 180, 240, 360].map((m) => `<option value="${m}" ${+a.cada_min === m ? "selected" : ""}>${m % 60 ? m + " min" : m / 60 + " h"}</option>`).join("")}</select>
        ${LG("de", "from")} <input type="time" name="desde_h" value="${esc(a.desde_h)}"> ${LG("a", "to")} <input type="time" name="hasta_h" value="${esc(a.hasta_h)}"></div>
      <div data-ver="una"><input type="datetime-local" name="una_vez" value="${esc((a.una_vez || "").replace(" ", "T"))}"></div>
      <details class="an-vig" ${a.vig_desde || a.vig_hasta ? "open" : ""} data-ver="horas cada"><summary>${LG("Vigencia (opcional)", "Valid dates (optional)")}</summary>
        <div class="row gap wrap">${LG("desde", "from")} <input type="date" name="vig_desde" value="${esc(a.vig_desde)}"> ${LG("hasta", "to")} <input type="date" name="vig_hasta" value="${esc(a.vig_hasta)}"></div></details>
    </div>
    <div class="an-sec"><b>${LG("Dónde", "Where")}</b>
      <label class="check"><input type="radio" name="destino" value="local" ${a.destino !== "red" ? "checked" : ""}> <span class="via rf on">📻 RF</span> ${LG("Solo este nodo (el radio local)", "This node only (the local radio)")}</label>
      <label class="check"><input type="radio" name="destino" value="red" ${a.destino === "red" ? "checked" : ""}> <span class="via rf on">📻 RF</span><span class="via net on">🌐 Net</span> ${LG("Este nodo y los nodos enlazados", "This node and the linked nodes")}</label>
      <small class="muted hidden" id="anRedAviso">⚠ ${LG("Se oye en todos los nodos conectados en ese momento.", "It's heard on every node connected at that moment.")}</small>
      <small class="muted an-hint" id="anDondeNota" data-ver="horas">ⓘ ${LG("En «A estas horas» esto pone todas las horas igual; después cambia arriba la que deba ser distinta. También es lo que se marca primero en «Transmitir ahora».", "In «At these times» this sets every time the same; then change above the one that should be different. It's also what's preselected in «Transmit now».")}</small>
    </div>
    ${isAdmin() && d.asl ? `<div class="an-sec"><b>☎ DTMF</b>
      <div class="row gap wrap"><div class="dtmf-cod"><span>*</span><input name="dtmf" value="${esc(a.dtmf || "")}" maxlength="8" placeholder="${LG("sin código", "no code")}" spellcheck="false" autocapitalize="characters"></div>
        <small class="muted">${LG("Marcando este código desde el radio sale el anuncio (espera canal libre). Se escribe en rpt.conf y funciona después de aplicar en Ajustes → DTMF.", "Dialing this code from the radio plays the announcement (it waits for a clear channel). It's written to rpt.conf and works after applying in Settings → DTMF.")}</small></div></div>` : ""}
    <p class="muted an-nota">ⓘ ${LG(`Si alguien está hablando, espera hasta ${d.espera_min} min a que se libere el canal; si no se libera, ese turno se salta y queda en la bitácora.`, `If someone is talking, it waits up to ${d.espera_min} min for the channel to clear; if it doesn't, that slot is skipped and logged.`)}</p>
    <div class="modal-actions"><button type="button" class="btn" id="anCancel">${LG("Cancelar", "Cancel")}</button><button class="btn primary" id="anSave">${LG("Guardar", "Save")}</button></div>
  </form>`);
  const f = $("#anForm"), prev = $("#anPrev");
  const repinta = pronResaltar(f.texto, d.pronuncia || [], $("#anDic"));
  const maxC = d.max_chars || 2000;
  const cuenta = () => { const n = f.texto.value.length; $("#anCuenta").textContent = `${n.toLocaleString()} / ${maxC.toLocaleString()} ${LG("caracteres", "characters")}`; $("#anCuenta").classList.toggle("warn-txt", n > maxC * 0.95); };
  f.texto.addEventListener("input", cuenta); cuenta();
  $("#anTxt").onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ""; if (!file) return;
    try {
      let t = await leerTxt(file);
      if (t.length > maxC) { toast(LG(`El archivo tiene ${t.length} caracteres; se cortó a ${maxC} (Ajustes → Voz cambia el tope)`, `The file has ${t.length} characters; it was cut to ${maxC} (Settings → Voice changes the limit)`), true); t = t.slice(0, maxC); }
      if (f.texto.value.trim() && !(await confirmBox(LG("¿Reemplazar el texto que ya está escrito?", "Replace the text already written?"), LG("Reemplazar", "Replace")))) return;
      f.texto.value = t; if (!f.nombre.value.trim()) f.nombre.value = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      repinta(); cuenta(); setTipo("tts");
    } catch (err) { toast(err.message, true); }
  };
  ed.voz = Object.assign({}, anVozDe(a) || {});
  if ($("#anVozSel")) anVozPanel(ed, d);
  horaPanel($("#anHz"), f.texto, repinta, !!d.eventos);
  const setTipo = (t) => {
    ed.tipo = t === "tts" || t === "url" ? t : "audio"; ed.pane = t;
    $$("#anTipo button").forEach((b) => b.classList.toggle("active", b.dataset.tipo === t));
    $$("#anForm [data-pane]").forEach((p) => p.classList.toggle("hidden", !p.dataset.pane.split(" ").includes(t)));
  };
  const setModo = (m) => {
    // Un anuncio nuevo «antes de un evento» casi siempre es para toda la red
    if (m === "evento" && nuevo && !ed.dondeTocado) { f.destino.value = "red"; red(); }
    ed.modo = m;
    $$("#anModo button").forEach((b) => b.classList.toggle("active", b.dataset.modo === m));
    $$("#anForm [data-ver]").forEach((p) => p.classList.toggle("hidden", !p.dataset.ver.split(" ").includes(m)));
  };
  // Cada hora en su renglón con dos casillas: 📻 RF (siempre: AllStar no puede mandar solo a los enlazados) y 🌐 Net
  const pintaHoras = () => {
    $("#anHoras").innerHTML = ed.horas.length ? ed.horas.map((x) => `<div class="an-hrow ${x.red ? "red" : ""}">
      <b>${x.h}</b>
      <label class="an-cas rf" title="${LG("Siempre sale por el radio de este nodo: AllStar no puede mandar un audio solo a los nodos enlazados", "It always goes out on this node's radio: AllStar can't send audio only to the linked nodes")}"><input type="checkbox" checked disabled> 📻 RF</label>
      <label class="an-cas net" title="${LG("Marcada: también sale a los nodos enlazados", "Checked: also goes out to the linked nodes")}"><input type="checkbox" data-hnet="${x.h}" ${x.red ? "checked" : ""}> 🌐 Net</label>
      <button type="button" class="an-hdel" data-hdel="${x.h}" title="${LG("Quitar", "Remove")} ${x.h}">✕</button></div>`).join("")
      : `<span class="muted">${LG("Agrega al menos una hora", "Add at least one time")}</span>`;
  };
  const pintaAntes = () => {
    const box = $("#anAntes"); if (!box) return;
    box.innerHTML = ed.antes.length ? ed.antes.map((m) => `<span class="chip">${m} min <button type="button" data-adel="${m}" title="${LG("Quitar", "Remove")}">✕</button></span>`).join("")
      : `<span class="muted">${LG("Agrega cuántos minutos antes", "Add how many minutes before")}</span>`;
  };
  const oye = (url) => { prev.src = url; prev.classList.remove("hidden"); prev.play().catch(() => {}); };
  const red = () => $("#anRedAviso").classList.toggle("hidden", f.destino.value !== "red");
  setTipo(a.tipo === "audio" ? "audio" : a.tipo === "url" ? "url" : "tts"); setModo(a.modo);
  if (f.url_falla) f.url_falla.value = a.url_falla || "respaldo";
  const urlProbar = async (conVoz, b) => {
    const box = $("#anUrlRes"); busy(b, true, conVoz ? LG("Generando voz…", "Generating voice…") : LG("Consultando…", "Checking…"));
    try {
      const r = await api("api/anuncios/url/probar", { method: "POST", json: { url: f.url.value.trim(), voz: anVozDatos(ed), con_voz: conVoz,
        respaldo: f.url_falla.value === "respaldo" ? f.texto.value : "" } });
      const est = { ok: ["ok", "✓ " + LG("Llegó el texto", "Text received")], vacio: ["", "○ " + LG("Hoy no hay nada", "Nothing today")], error: ["bad", "✗ Error"] }[r.estado] || ["", r.estado];
      box.innerHTML = `<p><span class="chip ${est[0]}">${est[1]}</span> <small class="muted">${esc(r.nota || "")}</small></p>` + (r.texto ? `
        <details ${conVoz ? "" : "open"}><summary>${LG("Como llegó", "As received")} · ${r.texto.length.toLocaleString()} ${LG("caracteres", "characters")} · ${r.parrafos} ${LG(r.parrafos === 1 ? "párrafo" : "párrafos", r.parrafos === 1 ? "paragraph" : "paragraphs")}</summary><pre translate="no">${esc(r.texto)}</pre></details>
        <details><summary>${LG("Como se dirá (variables y diccionario)", "As it will be said (variables and dictionary)")}</summary><pre translate="no">${esc(r.dicho || "")}</pre></details>` : "") +
        (r.url_audio ? `<p class="muted">${fmt(r.duracion)} · ${r.tramos.length > 1 ? LG(`${r.tramos.length} tramos: `, `${r.tramos.length} parts: `) + r.tramos.map((x) => fmt(x)).join(" + ") : LG("un solo tramo", "a single part")}${r.aviso ? " · ⚠ " + esc(r.aviso) : ""}</p>` : "");
      box.classList.remove("hidden");
      if (r.url_audio) oye(r.url_audio);
    } catch (e) { box.innerHTML = `<p class="note warn">${esc(e.message)}</p>`; box.classList.remove("hidden"); } finally { busy(b, false); }
  };
  if ($("#anUrlProbar")) { $("#anUrlProbar").onclick = (e) => urlProbar(false, e.currentTarget); $("#anUrlOir").onclick = (e) => urlProbar(true, e.currentTarget); } pintaHoras(); pintaAntes(); red();
  if (!nuevo && a.tipo === "audio") oyeGuardado();
  if (base && base.tipo === "audio") { prev.src = `api/biblioteca/${base.id}/audio`; prev.classList.remove("hidden"); }
  function oyeGuardado() { prev.src = `api/anuncios/${a.id}/audio?v=${encodeURIComponent(a.modificado)}`; prev.classList.remove("hidden"); }
  $("#anTipo").onclick = (e) => { const b = e.target.closest("[data-tipo]"); if (b) setTipo(b.dataset.tipo); };
  $("#anModo").onclick = (e) => { const b = e.target.closest("[data-modo]"); if (b) setModo(b.dataset.modo); };
  f.addEventListener("change", (e) => {
    if (e.target.name !== "destino") return;
    ed.dondeTocado = true; red();
    if (ed.modo === "horas") { ed.horas.forEach((x) => (x.red = f.destino.value === "red")); pintaHoras(); }
  });
  f.querySelector(".an-dias").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.diasrap) $$("#anForm [data-dia]").forEach((x) => x.classList.toggle("on", b.dataset.diasrap.includes(x.dataset.dia)));
    else b.classList.toggle("on");
  };
  $("#anHoras").onchange = (e) => {
    const net = e.target.closest("[data-hnet]");
    if (net) { ed.horas.find((y) => y.h === net.dataset.hnet).red = net.checked; pintaHoras(); }
  };
  $("#anHoras").onclick = (e) => {
    const del = e.target.closest("[data-hdel]");
    if (del) { ed.horas = ed.horas.filter((x) => x.h !== del.dataset.hdel); return pintaHoras(); }
  };
  $("#anHoraAdd").onclick = () => {
    const v = $("#anHoraNueva").value;
    if (v && !ed.horas.some((x) => x.h === v)) { ed.horas.push({ h: v, red: f.destino.value === "red" }); ed.horas.sort((p, q) => p.h.localeCompare(q.h)); pintaHoras(); }
  };
  if ($("#anAntes")) {
    $("#anAntes").onclick = (e) => { const b = e.target.closest("[data-adel]"); if (b) { ed.antes = ed.antes.filter((m) => m !== +b.dataset.adel); pintaAntes(); } };
    $("#anAntesAdd").onclick = () => {
      const v = Math.round(+$("#anAntesNuevo").value);
      if (v >= 1 && v <= 720 && !ed.antes.includes(v)) { ed.antes.push(v); ed.antes.sort((p, q) => q - p); pintaAntes(); }
    };
  }
  const plant = f.querySelector(".an-plant");
  if (plant) plant.onclick = (e) => {
    const b = e.target.closest("[data-plant]"); if (!b || b.disabled) return;
    const p = AN_PLANTILLAS.find((x) => x.id === b.dataset.plant);
    if (!f.nombre.value.trim() || AN_PLANTILLAS.some((x) => [x.es, x.en].includes(f.nombre.value))) f.nombre.value = LG(p.es, p.en);
    f.texto.value = p.texto; setTipo("tts"); repinta();
    f.cada_min.value = String(p.cada_min); f.desde_h.value = p.desde_h; f.hasta_h.value = p.hasta_h; setModo(p.modo);
    $$("#anForm [data-dia]").forEach((x) => x.classList.add("on"));
    $$(".an-plant [data-plant]").forEach((x) => x.classList.toggle("active", x === b));
  };
  f.addEventListener("click", (e) => {
    const b = e.target.closest(".an-vars [data-anvar]"); if (!b) return;
    const t = f.texto, p = t.selectionStart ?? t.value.length;
    t.value = t.value.slice(0, p) + b.dataset.anvar + t.value.slice(t.selectionEnd ?? p); t.focus(); repinta();
  });
  $("#anVozPlay").onclick = async () => {
    const b = $("#anVozPlay"); busy(b, true, LG("Generando…", "Generating…"));
    try {
      const r = await api("api/anuncios/voz", { method: "POST", json: { texto: f.texto.value, voz: anVozDatos(ed) } });
      $("#anVozMsg").textContent = `${fmt(r.duracion)} ${LG("de", "of")} ${r.max_seg} s` + (r.duracion > r.max_seg ? " · ⚠ " + LG("muy largo", "too long") : "");
      oye(r.url);
    } catch (e) { toast(e.message, true); } finally { busy(b, false); }
  };
  $("#anFile").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $("#anFileMsg").textContent = LG("Convirtiendo…", "Converting…");
    try {
      const r = await aWav8k(file, file.name);
      if (r.dur > d.max_seg + 0.5) throw new Error(LG(`Dura ${Math.round(r.dur)} s; el máximo es ${d.max_seg} s`, `It's ${Math.round(r.dur)} s long; the maximum is ${d.max_seg} s`));
      ed.archivo = r.file; ed.archivoNombre = file.name; ed.dur = r.dur;
      $("#anFileMsg").textContent = `${file.name} · ${fmt(r.dur)}`;
      oye(URL.createObjectURL(r.file));
    } catch (err) { $("#anFileMsg").textContent = "⚠ " + err.message; ed.archivo = null; }
  };
  if (puedeGrabar) $("#anRec").onclick = async () => {
    const b = $("#anRec");
    if (ed.rec) { ed.rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { toast(LG("No hay permiso para usar el micrófono", "No permission to use the microphone"), true); return; }
    const trozos = [], rec = new MediaRecorder(stream); ed.rec = rec;
    const t0 = Date.now(), reloj = setInterval(() => {
      const s = (Date.now() - t0) / 1000;
      $("#anRecMsg").textContent = `⏺ ${fmt(s)} ${LG("de", "of")} ${d.max_seg} s`;
      if (s >= d.max_seg) rec.stop();
    }, 250);
    rec.ondataavailable = (e) => e.data.size && trozos.push(e.data);
    rec.onstop = async () => {
      clearInterval(reloj); stream.getTracks().forEach((t) => t.stop()); ed.rec = null;
      b.textContent = "⏺ " + LG("Grabar otra vez", "Record again");
      try {
        const r = await aWav8k(new Blob(trozos, { type: rec.mimeType }), "grabacion");
        ed.archivo = r.file; ed.archivoNombre = LG("Grabación", "Recording") + " " + new Date().toLocaleDateString(); ed.dur = r.dur;
        $("#anRecMsg").textContent = `${LG("Grabado", "Recorded")} · ${fmt(r.dur)}`;
        oye(URL.createObjectURL(r.file));
      } catch (err) { $("#anRecMsg").textContent = "⚠ " + err.message; }
    };
    rec.start(); b.textContent = "⏹ " + LG("Terminar", "Stop");
  };
  $("#anCancel").onclick = () => { if (ed.rec) ed.rec.stop(); closeModal(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const datos = {
      nombre: f.nombre.value, tipo: ed.tipo, texto: f.texto.value, modo: ed.modo,
      dias: $$("#anForm [data-dia].on").map((x) => x.dataset.dia).join(""), horas: ed.horas,
      cada_min: f.cada_min.value, desde_h: f.desde_h.value, hasta_h: f.hasta_h.value, una_vez: f.una_vez.value,
      vig_desde: f.vig_desde.value, vig_hasta: f.vig_hasta.value, destino: f.destino.value, activo: a.activo,
      evento_id: f.evento_id ? f.evento_id.value : 0, antes: ed.antes, voz: anVozDatos(ed),
      url: f.url ? f.url.value.trim() : "", url_falla: f.url_falla ? f.url_falla.value : "respaldo",
    };
    if (f.dtmf) datos.dtmf = f.dtmf.value.trim().replace(/^\*/, "").toUpperCase();
    if (base) datos.biblioteca_id = base.id;
    const fd = new FormData();
    fd.append("datos", JSON.stringify(datos));
    if (ed.tipo === "audio" && ed.archivo) fd.append("archivo", ed.archivo, ed.archivo.name);
    const b = $("#anSave"); busy(b, true, ed.tipo === "tts" ? LG("Generando voz…", "Generating voice…") : LG("Guardando…", "Saving…"));
    try {
      await run(() => api(nuevo ? "api/anuncios" : "api/anuncios/" + a.id, { method: nuevo ? "POST" : "PUT", form: fd }), LG("Anuncio guardado", "Announcement saved"));
      closeModal(); loadProg();
      if (f.dtmf && (datos.dtmf || "") !== (a.dtmf || "")) ofrecerAplicar(LG("El código DTMF del anuncio", "The announcement's DTMF code"));
    } catch {} finally { busy(b, false); }
  };
}

/* ── Programación → Biblioteca de voz (biblioteca.py) ────────────────────── */
async function loadBiblioteca() {
  clearTimeout(S.anT);
  try {
    if (!S.an) S.an = await api("api/anuncios");
    const q = new URLSearchParams({ q: S.biQ || "", orden: S.biOrden || "fecha" });
    S.bi = await api("api/biblioteca?" + q);
    renderBiblioteca();
  } catch (e) { $("#biList").innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
function renderBiblioteca() {
  const d = S.bi, puede = puedeAnunciar(), asl = S.an && S.an.asl;
  $("#biCnt").textContent = d.items.length && !S.biQ ? d.items.length : "";
  $("#biNew").classList.toggle("hidden", !puede);
  $("#biTxtLbl").classList.toggle("hidden", !puede || !(S.an && S.an.voz.lista));
  if (!d.items.length) {
    $("#biList").innerHTML = `<p class="empty">${S.biQ ? LG("Nada coincide con la búsqueda.", "Nothing matches the search.")
      : LG("La biblioteca está vacía. Guarda aquí audios para usarlos después: en un anuncio, o transmitirlos una vez.", "The library is empty. Keep audio here to use later: in an announcement, or to transmit once.")}</p>`;
    return;
  }
  $("#biList").innerHTML = d.items.map((b) => {
    const voz = anVozDe(b);
    return `<div class="card an-card bi-card">
      <div class="an-top"><h3 translate="no">📚 ${esc(b.nombre)}</h3><span class="an-dur">${fmt(b.duracion)}</span></div>
      ${b.notas ? `<div class="meta" translate="no">${esc(b.notas)}</div>` : ""}
      <div class="an-que">${b.tipo === "tts" ? `🗣 <span translate="no">«${esc(b.texto.length > 140 ? b.texto.slice(0, 140) + "…" : b.texto)}»</span>` : `🎵 <span translate="no">${esc(b.archivo_nombre || "audio.wav")}</span>`}</div>
      ${voz ? `<div class="meta">🎙 ${LG("Voz", "Voice")}: <span translate="no">${esc(anVozNombre(voz))}</span></div>` : ""}
      <div class="meta muted">${anFecha(b.modificado)}${b.creado_por ? " · " + esc(b.creado_por) : ""}</div>
      <div class="actions">
        <button type="button" class="btn sm ro" data-biplay="${b.id}" data-v="${esc(b.modificado)}">▶ ${LG("Escuchar", "Listen")}</button>
        <a class="btn sm ro" href="api/biblioteca/${b.id}/descargar" download title="${LG("Descargar (WAV 8 kHz)", "Download (8 kHz WAV)")}">⬇</a>
        ${puede && asl ? `<button type="button" class="btn sm danger-soft" data-biaire="${b.id}">📡 ${LG("Transmitir ahora", "Transmit now")}</button>
          <button type="button" class="btn sm" data-biprog="${b.id}" title="${LG("Abre un anuncio nuevo con este audio (se copia)", "Opens a new announcement with this audio (it's copied)")}">📢 ${LG("Programar como anuncio", "Schedule as announcement")}</button>` : ""}
        ${puede ? `<button type="button" class="btn sm" data-biedit="${b.id}">✏️ ${LG("Editar", "Edit")}</button>
          <button type="button" class="btn sm ghost" data-bidup="${b.id}" title="${LG("Duplicar", "Duplicate")}">⧉</button>
          <button type="button" class="btn sm ghost" data-bidel="${b.id}" title="${LG("Borrar", "Delete")}">🗑</button>` : ""}
      </div></div>`;
  }).join("");
}
let biAudio = null;
$("#biList").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.biplay) {
    const L = "▶ " + LG("Escuchar", "Listen");
    if (biAudio && !biAudio.paused && biAudio.dataset.id === b.dataset.biplay) { biAudio.pause(); b.textContent = L; return; }
    if (biAudio) biAudio.pause();
    $$("#biList [data-biplay]").forEach((x) => (x.textContent = L));
    biAudio = new Audio(`api/biblioteca/${b.dataset.biplay}/audio?v=${encodeURIComponent(b.dataset.v)}`);
    biAudio.dataset.id = b.dataset.biplay; biAudio.onended = () => (b.textContent = L);
    b.textContent = "⏸ " + LG("Detener", "Stop");
    biAudio.play().catch((err) => { toast(err.message, true); b.textContent = L; });
    return;
  }
  const id = +(b.dataset.biaire || b.dataset.biprog || b.dataset.biedit || b.dataset.bidup || b.dataset.bidel);
  const it = (S.bi.items || []).find((x) => x.id === id); if (!it) return;
  if (b.dataset.biedit) return bibEditor(it);
  if (b.dataset.biprog) { progSub("anuncios"); loadProg(); return anuncioEditor(null, it); }
  if (b.dataset.bidup) { await run(() => api(`api/biblioteca/${id}/duplicar`, { method: "POST" }), LG("Duplicado", "Duplicated")).catch(() => {}); return loadBiblioteca(); }
  if (b.dataset.bidel) {
    if (!(await confirmBox(LG(`¿Borrar «${it.nombre}» de la biblioteca? Los anuncios que ya lo usan no cambian (tienen su copia).`, `Delete «${it.nombre}» from the library? Announcements already using it don't change (they have their own copy).`), LG("Borrar", "Delete")))) return;
    await run(() => api("api/biblioteca/" + id, { method: "DELETE" }), LG("Borrado", "Deleted")).catch(() => {});
    return loadBiblioteca();
  }
  if (b.dataset.biaire) {
    const destino = await anElegirVia({ nombre: it.nombre, destino: "local" });
    if (!destino) return;
    await run(() => api(`api/biblioteca/${id}/ahora`, { method: "POST", json: { destino } }), LG("En camino al aire", "On its way to air")).catch(() => {});
  }
});
$("#biQ").addEventListener("input", (e) => { clearTimeout(S.biQT); S.biQT = setTimeout(() => { S.biQ = e.target.value.trim(); loadBiblioteca(); }, 300); });
$("#biOrden").onchange = (e) => { S.biOrden = e.target.value; loadBiblioteca(); };
$("#biNew").onclick = () => bibEditor(null);
$("#biTxtMany").onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = ""; if (!files.length) return;
  const max = (S.bi && S.bi.max_lote) || 20;
  if (files.length > max) return toast(LG(`Máximo ${max} archivos a la vez`, `${max} files at most`), true);
  try {
    const archivos = [];
    for (const f of files) archivos.push({ nombre: f.name, texto: await leerTxt(f) });
    const r = await run(() => api("api/biblioteca/txt", { method: "POST", json: { archivos } }), LG(`Generando ${files.length} audios…`, `Generating ${files.length} audios…`));
    const mal = r.resultados.filter((x) => !x.ok);
    toast(LG(`${r.resultados.length - mal.length} agregados`, `${r.resultados.length - mal.length} added`) + (mal.length ? " · ⚠ " + mal.map((x) => x.nombre + ": " + x.error).join(" · ") : ""), !!mal.length);
  } catch (err) { toast(err.message, true); }
  loadBiblioteca();
};
function bibEditor(b) {
  const d = S.an, nuevo = !b;
  b = b || { nombre: "", notas: "", tipo: d.voz.lista ? "tts" : "audio", texto: "", voz: "" };
  const ed = { tipo: b.tipo, archivo: null, archivoNombre: b.archivo_nombre || "", dur: b.duracion || 0, voz: Object.assign({}, anVozDe(b) || {}) };
  const max = (S.bi && S.bi.max_seg) || 170, maxC = d.max_chars || 2000;
  const puedeGrabar = !!(window.isSecureContext && navigator.mediaDevices && window.MediaRecorder);
  const vars = (d.voz.variables || []).map(([v, t]) => `<button type="button" class="chip" data-anvar="${esc(v)}" title="${esc(LG(t, AN_VAR_EN[v] || t))}" translate="no">${esc(v)}</button>`).join("");
  openModal(nuevo ? LG("Agregar a la biblioteca", "Add to the library") : LG("Editar audio de la biblioteca", "Edit library audio"), `<form id="biForm" class="an-form" autocomplete="off">
    <label>${LG("Nombre", "Name")}<input name="nombre" maxlength="80" required value="${esc(b.nombre)}" placeholder="${LG("Bienvenida a la red", "Net welcome")}"></label>
    <label>${LG("Notas (opcional)", "Notes (optional)")}<input name="notas" maxlength="500" value="${esc(b.notas || "")}"></label>
    <div class="an-sec"><b>${LG("Qué dice", "What it says")}</b>
      <div class="seg" id="biTipo">
        <button type="button" data-tipo="tts">🗣 ${LG("Texto → voz", "Text → voice")}</button>
        <button type="button" data-tipo="audio">🎵 ${LG("Subir audio", "Upload audio")}</button>
        ${puedeGrabar ? `<button type="button" data-tipo="grabar">🎙 ${LG("Grabar aquí", "Record here")}</button>` : ""}
      </div>
      <div data-pane="tts"><textarea name="texto" rows="4" maxlength="${maxC}">${esc(b.texto || "")}</textarea>
        <div class="row gap wrap an-txtbar"><label class="btn sm ghost" style="margin:0">📄 ${LG("Cargar .txt", "Load .txt")}<input type="file" id="anTxt" accept=".txt,text/plain" hidden></label><small class="muted" id="anCuenta"></small></div>
        <div class="an-vars"><span class="muted">${LG("Variables", "Variables")}:</span> ${vars}</div>
        ${d.voz.motor === "azure" ? `<details class="an-vozsel" id="anVozSel" ${anVozDe(b) ? "open" : ""}><summary>🎙 ${LG("Voz", "Voice")}: <span id="anVozRes"></span></summary>
          <div class="grid2"><label>${LG("Voz", "Voice")}<select id="anVozV"><option value="">${LG("La de Ajustes", "The one in Settings")}</option></select></label>
            <label>${LG("Estilo", "Style")}<select id="anVozE"><option value="general">general</option></select></label>
            <label>${LG("Velocidad (%)", "Speed (%)")}<input id="anVozR" type="number" min="50" max="200"></label>
            <label>${LG("Tono (Hz)", "Pitch (Hz)")}<input id="anVozP" type="number" min="-50" max="50"></label></div></details>` : ""}
        <div class="row gap wrap"><button type="button" class="btn sm" id="anVozPlay">▶ ${LG("Escuchar", "Listen")}</button><span class="muted" id="anVozMsg">${esc(d.voz.nombre || "")}</span></div></div>
      <div data-pane="audio" class="hidden"><label class="btn sm" style="margin:0">📁 ${LG("Elegir archivo", "Choose file")}<input type="file" id="biFile" accept="audio/*" hidden></label>
        <span class="muted" id="biFileMsg">${ed.archivoNombre ? esc(ed.archivoNombre) + " · " + fmt(ed.dur) : LG("MP3, WAV, M4A u OGG", "MP3, WAV, M4A or OGG")}</span></div>
      <div data-pane="grabar" class="hidden"><button type="button" class="btn sm" id="biRec">⏺ ${LG("Grabar", "Record")}</button> <span class="muted" id="biRecMsg">${LG("Habla cerca del micrófono", "Speak close to the microphone")}</span></div>
      <audio id="anPrev" controls class="hidden"></audio>
      <small class="muted">${LG(`Máximo ${max} s. Si el texto lleva variables ({hora}, {fecha_larga}…), la voz se hace otra vez al transmitirse.`, `${max} s maximum. If the text has variables ({hora}, {fecha_larga}…), the voice is made again when it's transmitted.`)}</small>
    </div>
    <div class="modal-actions"><button type="button" class="btn" id="biCancel">${LG("Cancelar", "Cancel")}</button><button class="btn primary" id="biSave">${LG("Guardar", "Save")}</button></div>
  </form>`);
  const f = $("#biForm"), prev = $("#anPrev");
  const oye = (url) => { prev.src = url; prev.classList.remove("hidden"); prev.play().catch(() => {}); };
  const setTipo = (t) => {
    ed.tipo = t === "tts" ? "tts" : "audio";
    $$("#biTipo button").forEach((x) => x.classList.toggle("active", x.dataset.tipo === t));
    $$("#biForm [data-pane]").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== t));
  };
  setTipo(b.tipo === "audio" ? "audio" : "tts");
  if (!nuevo && b.tipo === "audio") { prev.src = `api/biblioteca/${b.id}/audio?v=${encodeURIComponent(b.modificado)}`; prev.classList.remove("hidden"); }
  $("#biTipo").onclick = (e) => { const x = e.target.closest("[data-tipo]"); if (x) setTipo(x.dataset.tipo); };
  const cuenta = () => { const n = f.texto.value.length; $("#anCuenta").textContent = `${n.toLocaleString()} / ${maxC.toLocaleString()} ${LG("caracteres", "characters")}`; };
  f.texto.addEventListener("input", cuenta); cuenta();
  f.addEventListener("click", (e) => {
    const x = e.target.closest(".an-vars [data-anvar]"); if (!x) return;
    const t = f.texto, p = t.selectionStart ?? t.value.length;
    t.value = t.value.slice(0, p) + x.dataset.anvar + t.value.slice(t.selectionEnd ?? p); t.focus(); cuenta();
  });
  $("#anTxt").onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ""; if (!file) return;
    try {
      let t = await leerTxt(file);
      if (t.length > maxC) { toast(LG(`Se cortó a ${maxC} caracteres`, `Cut to ${maxC} characters`), true); t = t.slice(0, maxC); }
      f.texto.value = t; if (!f.nombre.value.trim()) f.nombre.value = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      cuenta(); setTipo("tts");
    } catch (err) { toast(err.message, true); }
  };
  if ($("#anVozSel")) anVozPanel(ed, d);
  $("#anVozPlay").onclick = async () => {
    const x = $("#anVozPlay"); busy(x, true, LG("Generando…", "Generating…"));
    try { const r = await api("api/anuncios/voz", { method: "POST", json: { texto: f.texto.value, voz: anVozDatos(ed) } });
      $("#anVozMsg").textContent = fmt(r.duracion) + (r.duracion > max ? " · ⚠ " + LG("muy largo", "too long") : ""); oye(r.url);
    } catch (err) { toast(err.message, true); } finally { busy(x, false); }
  };
  $("#biFile").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $("#biFileMsg").textContent = LG("Convirtiendo…", "Converting…");
    try {
      const r = await aWav8k(file, file.name);
      if (r.dur > max + 0.5) throw new Error(LG(`Dura ${Math.round(r.dur)} s; el máximo es ${max} s`, `It's ${Math.round(r.dur)} s long; the maximum is ${max} s`));
      ed.archivo = r.file; ed.archivoNombre = file.name; ed.dur = r.dur;
      $("#biFileMsg").textContent = `${file.name} · ${fmt(r.dur)}`; oye(URL.createObjectURL(r.file));
    } catch (err) { $("#biFileMsg").textContent = "⚠ " + err.message; ed.archivo = null; }
  };
  if (puedeGrabar) $("#biRec").onclick = async () => {
    const x = $("#biRec");
    if (ed.rec) { ed.rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { toast(LG("No hay permiso para usar el micrófono", "No permission to use the microphone"), true); return; }
    const trozos = [], rec = new MediaRecorder(stream); ed.rec = rec;
    const t0 = Date.now(), reloj = setInterval(() => {
      const sg = (Date.now() - t0) / 1000;
      $("#biRecMsg").textContent = `⏺ ${fmt(sg)} ${LG("de", "of")} ${max} s`;
      if (sg >= max) rec.stop();
    }, 250);
    rec.ondataavailable = (ev) => ev.data.size && trozos.push(ev.data);
    rec.onstop = async () => {
      clearInterval(reloj); stream.getTracks().forEach((t) => t.stop()); ed.rec = null;
      x.textContent = "⏺ " + LG("Grabar otra vez", "Record again");
      try {
        const r = await aWav8k(new Blob(trozos, { type: rec.mimeType }), "grabacion");
        ed.archivo = r.file; ed.archivoNombre = LG("Grabación", "Recording") + " " + new Date().toLocaleDateString(); ed.dur = r.dur;
        $("#biRecMsg").textContent = `${LG("Grabado", "Recorded")} · ${fmt(r.dur)}`; oye(URL.createObjectURL(r.file));
      } catch (err) { $("#biRecMsg").textContent = "⚠ " + err.message; }
    };
    rec.start(); x.textContent = "⏹ " + LG("Terminar", "Stop");
  };
  $("#biCancel").onclick = () => { if (ed.rec) ed.rec.stop(); closeModal(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append("datos", JSON.stringify({ nombre: f.nombre.value, notas: f.notas.value, tipo: ed.tipo, texto: f.texto.value, voz: anVozDatos(ed) }));
    if (ed.tipo === "audio" && ed.archivo) fd.append("archivo", ed.archivo, ed.archivo.name);
    const x = $("#biSave"); busy(x, true, ed.tipo === "tts" ? LG("Generando voz…", "Generating voice…") : LG("Guardando…", "Saving…"));
    try {
      await run(() => api(nuevo ? "api/biblioteca" : "api/biblioteca/" + b.id, { method: nuevo ? "POST" : "PUT", form: fd }), LG("Guardado en la biblioteca", "Saved to the library"));
      closeModal(); loadBiblioteca();
    } catch {} finally { busy(x, false); }
  };
}

/* Voz propia de un anuncio (Azure): {} o {azure_voice, azure_style, azure_rate, azure_pitch} */
function anVozDe(a) {
  let v = a && a.voz;
  if (typeof v === "string") { try { v = v ? JSON.parse(v) : null; } catch { v = null; } }
  return v && v.azure_voice ? v : null;
}
const anVozNombre = (v) => {
  const n = String(v.azure_voice || "").replace(/^[a-z]{2,3}-[A-Z0-9]{2,8}-/, "").replace(/Neural$/, "");
  const ex = [v.azure_style && v.azure_style !== "general" ? v.azure_style : "", +v.azure_rate && +v.azure_rate !== 100 ? v.azure_rate + " %" : "",
    +v.azure_pitch ? (v.azure_pitch > 0 ? "+" : "") + v.azure_pitch + " Hz" : ""].filter(Boolean);
  return n + (ex.length ? " · " + ex.join(" · ") : "");
};
function anVozDatos(ed) {
  const v = ed.voz || {};
  return v.azure_voice ? { azure_voice: v.azure_voice, azure_style: v.azure_style || "general",
    azure_rate: +v.azure_rate || 100, azure_pitch: +v.azure_pitch || 0 } : {};
}
async function anVozPanel(ed, d) {
  // Estilo, velocidad y tono se pueden cambiar también con la voz de Ajustes: si algo es distinto
  // de Ajustes se guarda como voz propia del anuncio; si todo es igual, el anuncio sigue a Ajustes.
  const base = d.voz.ajustes || {}, selV = $("#anVozV"), selE = $("#anVozE"), r = $("#anVozR"), p = $("#anVozP");
  const bV = base.azure_voice || "es-MX-DaliaNeural", bE = base.azure_style || "general", bR = +base.azure_rate || 100, bP = +base.azure_pitch || 0;
  const baseNom = anVozNombre({ azure_voice: bV, azure_style: bE, azure_rate: bR, azure_pitch: bP });
  const res = () => { $("#anVozRes").textContent = ed.voz.azure_voice ? anVozNombre(ed.voz) : LG("la de Ajustes", "the one in Settings") + " (" + baseNom + ")"; };
  const estilos = (quiero) => {
    const v = (S.anVoces || []).find((x) => x.name === (selV.value || bV));
    const lista = ["general"].concat((v && v.styles) || []).concat(quiero && quiero !== "general" ? [quiero] : []);
    const ok = lista.includes(quiero) ? quiero : "general";
    selE.innerHTML = lista.filter((x, i, arr) => arr.indexOf(x) === i).map((x) => `<option ${x === ok ? "selected" : ""}>${esc(x)}</option>`).join("");
  };
  const usar = () => {
    const st = selE.value || "general", rr = +r.value || 100, pp = +p.value || 0;
    ed.voz = !selV.value && st === bE && rr === bR && pp === bP ? {}
      : { azure_voice: selV.value || bV, azure_style: st, azure_rate: rr, azure_pitch: pp };
    res();
  };
  const ya = ed.voz.azure_voice || "";
  r.value = ed.voz.azure_rate || bR; p.value = ed.voz.azure_pitch ?? bP;
  if (ya) selV.insertAdjacentHTML("beforeend", `<option value="${esc(ya)}" selected>${esc(ya)}</option>`);
  estilos(ed.voz.azure_style || bE);
  res();
  selV.onchange = () => { estilos(selE.value); usar(); };
  selE.onchange = r.oninput = p.oninput = usar;
  if (!S.anVoces) {
    try { S.anVoces = (await api("api/anuncios/voces")).voces; } catch (e) { toast(e.message, true); S.anVoces = null; return; }
  }
  const lista = S.anVoces;
  selV.innerHTML = `<option value="">${LG("La de Ajustes", "The one in Settings")} (${esc(baseNom)})</option>` + lista.map((v) =>
    `<option value="${esc(v.name)}" ${v.name === ya ? "selected" : ""}>${esc(v.display)} · ${esc(v.locale)} · ${esc(LG(v.gender, { Female: "Female", Male: "Male" }[v.gender] || v.gender))}</option>`).join("") +
    (ya && !lista.some((v) => v.name === ya) ? `<option value="${esc(ya)}" selected>⚠ ${esc(ya)} (${LG("ya no existe", "no longer exists")})</option>` : "");
  estilos(ed.voz.azure_style || bE);
}
/* Archivo .txt → texto: UTF-8 y, si no lo es, Windows-1252 (el Bloc de notas viejo). Renglón en blanco = pausa breve. */
async function leerTxt(file) {
  if (file.size > 200000) throw new Error(LG("Ese archivo es muy grande para un anuncio", "That file is too big for an announcement"));
  const buf = await file.arrayBuffer();
  let t;
  try { t = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { t = new TextDecoder("windows-1252").decode(buf); }
  return t.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* ── Ajustes → Voz ───────────────────────────────────────────────────────── */
async function loadVoz() {
  const f = $("#setForm");
  try {
    const v = await api("api/voz");
    $$("#setForm [name=tts_engine] option").forEach((o) => { o.disabled = !!o.value && !v.motores.includes(o.value); });
    $("#vozHint").textContent = LG("Ahora se usa: ", "Now in use: ") + (v.nombres[v.motor] || v.motor) + (v.lista ? "" : " · ⚠ " + LG("falta configurarla", "needs setting up")) +
      (v.motores.includes("piper") ? "" : " · " + LG("Piper no está instalado (sudo apt install asl3-tts)", "Piper isn't installed (sudo apt install asl3-tts)"));
    S.vozMotores = v.motores;
    S.vozTot = v.tot_s;
    anTotAviso();
  } catch {}
  for (const [k, set] of [["azure_key", "azure_key_set"], ["eleven_key", "eleven_key_set"]]) {
    f[k].value = "";
    f[k].placeholder = S.cfg && S.cfg[set] ? "•••••• " + LG("(guardada; escribe para cambiarla)", "(saved; type to change it)") : "";
  }
  if (S.cfg) elevenOption(S.cfg.eleven_voice, S.cfg.eleven_voice_name);
  vozVer();
}
function anTotAviso() {
  const f = $("#setForm"), h = $("#anTotHint"); if (!h) return;
  const seg = +f.anuncio_max_seg.value || 60, tot = S.vozTot;
  const sil = (+f.ptt_on_delay.value || 0) + (+f.ptt_off_delay.value || 0);
  h.classList.toggle("warn-txt", !!(tot && seg >= tot - 5));
  h.textContent = LG("De 30 a 170 s. Por omisión 60.", "From 30 to 170 s. Default 60.") + (tot
    ? " " + (seg >= tot - 5 ? "⚠ " + LG(`El TOT de este nodo es de ${tot} s: un anuncio tan largo lo cortaría. Déjalo al menos 5 s abajo, y revisa el TOT de los nodos enlazados.`,
        `This node's TOT is ${tot} s: an announcement that long would be cut. Keep it at least 5 s below, and check the TOT of the linked nodes.`)
      : LG(`TOT de este nodo: ${tot} s (revisa también el de los nodos enlazados).`, `This node's TOT: ${tot} s (check the linked nodes' too).`)) : "") +
    (sil ? " " + LG(`La voz puede durar ${Math.max(10, Math.floor(seg - sil))} s (${seg} s menos ${sil.toFixed(1)} s de silencios).`,
      `The voice can last ${Math.max(10, Math.floor(seg - sil))} s (${seg} s minus ${sil.toFixed(1)} s of silence).`) : "");
}
["anuncio_max_seg", "ptt_on_delay", "ptt_off_delay"].forEach((n) => $("#setForm")[n].addEventListener("input", anTotAviso));
function vozVer() {
  const sel = $("#setForm").tts_engine.value || ((S.vozMotores || []).includes("piper") ? "piper" : "azure");
  $$("#setForm .only-azure").forEach((x) => x.classList.toggle("hidden", sel !== "azure"));
  $$("#setForm .only-elevenlabs").forEach((x) => x.classList.toggle("hidden", sel !== "elevenlabs"));
}
function elevenOption(id, name) {
  const sel = $("#elevenVoice");
  if (id && ![...sel.options].some((o) => o.value === id)) sel.insertAdjacentHTML("beforeend", `<option value="${esc(id)}">${esc(name || id)}</option>`);
  sel.value = id || "";
}
$("#elevenVoice").addEventListener("change", (e) => {
  const o = e.target.selectedOptions[0];
  $("#setForm").eleven_voice_name.value = o && o.value ? o.dataset.nombre || o.textContent : "";
});
$("#btnElevenVoices").onclick = async () => {
  const f = $("#setForm"), b = $("#btnElevenVoices"), sel = $("#elevenVoice"), antes = sel.value; busy(b, true, "…");
  try {
    const r = await api("api/elevenlabs/voces", { method: "POST", json: { eleven_key: f.eleven_key.value } });
    sel.innerHTML = `<option value="">— ${LG("Elige una voz", "Choose a voice")} —</option>` + r.voces.map((v) => `<option value="${esc(v.name)}" data-nombre="${esc(v.display)}">${esc(v.display)}${v.gender ? " · " + esc(LG(v.gender, { Femenina: "Female", Masculina: "Male" }[v.gender] || v.gender)) : ""}${v.locale ? " · " + esc(v.locale) : ""}</option>`).join("");
    if (antes) elevenOption(antes, S.cfg && S.cfg.eleven_voice_name);
    toast(LG(`${r.voces.length} voces en tu cuenta: elige una y guarda`, `${r.voces.length} voices in your account: pick one and save`));
  } catch (e) { toast(e.message, true); } finally { busy(b, false); }
};

/* ── Ajustes → Clima ─────────────────────────────────────────────────────── */
function loadClima() {
  const f = $("#setForm");
  f.wx_pws_key.value = "";
  f.wx_pws_key.placeholder = S.cfg && S.cfg.wx_pws_key_set ? "•••••• " + LG("(guardada; escribe para cambiarla)", "(saved; type to change it)") : "";
  if (S.cfg && S.cfg.wx_pws_station) $("#wxPws").open = true;
  $("#wxEstado").textContent = S.cfg && S.cfg.wx_lat && S.cfg.wx_lon ? "" : LG("Falta la ubicación", "Location missing");
  $("#btnWxAqui").classList.toggle("hidden", !(window.isSecureContext && navigator.geolocation));
}
$("#btnWxAqui").onclick = () => {
  const b = $("#btnWxAqui"); busy(b, true, "…");
  navigator.geolocation.getCurrentPosition((p) => {
    busy(b, false);
    const f = $("#setForm");
    f.wx_lat.value = p.coords.latitude.toFixed(4); f.wx_lon.value = p.coords.longitude.toFixed(4);
    toast(LG("Ubicación de este navegador puesta: escribe cómo se dice el lugar y guarda", "This browser's location set: type how to say the place and save"));
  }, (e) => { busy(b, false); toast(LG("El navegador no dio la ubicación", "The browser didn't give the location") + (e && e.message ? ": " + e.message : ""), true); },
  { timeout: 15000 });
};
async function wxBuscar() {
  const b = $("#btnWxBuscar"), box = $("#wxLugares"); busy(b, true, "…");
  try {
    const r = await api("api/clima/buscar?idioma=" + (window.HAMNA_LANG || "es") + "&q=" + encodeURIComponent($("#wxBuscar").value));
    box.innerHTML = r.lugares.length ? r.lugares.map((l, i) => `<button type="button" class="wx-lugar" data-wxi="${i}"><b translate="no">${esc(l.nombre)}</b> <span class="muted" translate="no">${esc([l.region, l.pais].filter(Boolean).join(", "))} · ${l.lat}, ${l.lon}${l.poblacion ? " · " + l.poblacion.toLocaleString() + " " + LG("hab.", "pop.") : ""}</span></button>`).join("")
      : `<p class="muted">${LG("No encontré ese lugar. Prueba con otro nombre o escribe la latitud y la longitud.", "I couldn't find that place. Try another name or type the latitude and longitude.")}</p>`;
    box.classList.remove("hidden");
    S.wxLugares = r.lugares;
  } catch (e) { toast(e.message, true); } finally { busy(b, false); }
}
$("#btnWxBuscar").onclick = wxBuscar;
$("#wxBuscar").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); wxBuscar(); } });
$("#wxLugares").onclick = (e) => {
  const b = e.target.closest("[data-wxi]"); if (!b) return;
  const l = S.wxLugares[+b.dataset.wxi], f = $("#setForm");
  f.wx_lat.value = l.lat; f.wx_lon.value = l.lon; f.wx_lugar.value = l.nombre;
  $("#wxLugares").classList.add("hidden");
  toast(LG(`${l.nombre}: guarda para usarlo`, `${l.nombre}: save to use it`));
};
$("#btnWxProbar").onclick = async () => {
  const f = $("#setForm"), b = $("#btnWxProbar"), box = $("#wxPrueba"); busy(b, true, LG("Consultando…", "Checking…"));
  try {
    const r = await api("api/clima/probar", { method: "POST", json: { wx_lat: f.wx_lat.value, wx_lon: f.wx_lon.value, wx_lugar: f.wx_lugar.value,
      wx_unidades: f.wx_unidades.value, wx_pws_station: f.wx_pws_station.value, wx_pws_key: f.wx_pws_key.value } });
    $("#wxEstado").textContent = "✅ " + LG("Fuente", "Source") + ": " + r.fuente;
    box.innerHTML = (r.avisos.length ? `<p class="note warn">⚠ ${r.avisos.map(esc).join("<br>")}</p>` : "") +
      `<table class="wx-tabla"><tbody>${r.variables.map((v) => `<tr><td translate="no"><code>${esc(v.var)}</code></td><td translate="no">${v.dice ? "«" + esc(v.dice) + "»" : `<span class="muted">${LG("(sin dato)", "(no data)")}</span>`}</td></tr>`).join("")}</tbody></table>` +
      `<small class="muted">${LG("Así lo diría la voz ahora. Si cambiaste algo, guarda para que los anuncios lo usen.", "This is what the voice would say now. If you changed something, save so the announcements use it.")}</small>`;
    box.classList.remove("hidden");
  } catch (e) { $("#wxEstado").textContent = "⚠ " + e.message; box.classList.add("hidden"); } finally { busy(b, false); }
};
$("#setForm").tts_engine.addEventListener("change", vozVer);
$("#btnVoices").onclick = async () => {
  const f = $("#setForm"), b = $("#btnVoices"); busy(b, true, "…");
  try {
    const r = await api("api/azure/voces", { method: "POST", json: { azure_key: f.azure_key.value, azure_region: f.azure_region.value } });
    $("#azureVoices").innerHTML = r.voces.map((v) => `<option value="${esc(v.name)}">${esc(v.display)} · ${esc(v.locale)} · ${esc(v.gender)}</option>`).join("");
    toast(LG(`${r.voces.length} voces cargadas: escribe o elige una en «Voz»`, `${r.voces.length} voices loaded: type or pick one in «Voice»`));
  } catch (e) { toast(e.message, true); } finally { busy(b, false); }
};
$("#btnVozTest").onclick = async () => {
  const b = $("#btnVozTest"); busy(b, true, LG("Generando…", "Generating…"));
  try {
    const r = await api("api/anuncios/voz", { method: "POST", json: { texto: $("#vozTest").value } });
    const au = $("#vozTestAudio"); au.src = r.url; au.classList.remove("hidden"); au.play().catch(() => {});
  } catch (e) { toast(e.message, true); } finally { busy(b, false); }
};

/* ── Programación → Alertas (clima, pronóstico y sismos) ─────────────────── */
S.progSub = (() => { try { return localStorage.getItem("aslscan.progsub") || "anuncios"; } catch { return "anuncios"; } })();
function progSub(k) {
  S.progSub = k === "alertas" || k === "biblioteca" ? k : "anuncios";
  try { localStorage.setItem("aslscan.progsub", S.progSub); } catch {}
  $$("#progTabs [data-prog]").forEach((b) => { b.classList.toggle("active", b.dataset.prog === S.progSub); b.setAttribute("aria-selected", b.dataset.prog === S.progSub); });
  $("#anView").classList.toggle("hidden", S.progSub !== "anuncios");
  $("#alView").classList.toggle("hidden", S.progSub !== "alertas");
  $("#biView").classList.toggle("hidden", S.progSub !== "biblioteca");
  $("#btnNewAnuncio").classList.toggle("hidden", S.progSub !== "anuncios" || !(S.an && S.an.asl && puedeAnunciar()));
}
$("#progTabs").onclick = (e) => { const b = e.target.closest("[data-prog]"); if (b) { progSub(b.dataset.prog); loadProg(); } };
const AL_U = (imp) => ({ vel: imp ? "mph" : "km/h", lluvia: imp ? "in/h" : "mm/h", presion: imp ? "inHg" : "hPa", temp: imp ? "°F" : "°C", mm: imp ? "in" : "mm" });
const AL_TIPO_U = { viento: "vel", racha: "vel", lluvia: "lluvia", presion: "presion", calor: "temp", frio: "temp" };
const AL_NOMBRE_EN = { "Viento": "Wind", "Rachas": "Gusts", "Lluvia": "Rain", "Calor": "Heat", "Frío": "Cold", "Presión (baja en 3 h)": "Pressure (drop in 3 h)",
  "Tormenta eléctrica": "Thunderstorm", "Lluvia fuerte": "Heavy rain", "Rachas fuertes": "Strong gusts" };
const alN = (t) => LG(t, AL_NOMBRE_EN[t] || t);
const alNum = (v, d = 1) => v == null ? "—" : (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toLocaleString();
const alHace = (ts) => { if (!ts) return LG("todavía no", "not yet"); const m = Math.round((Date.now() / 1000 - ts) / 60); return m < 1 ? LG("hace un momento", "just now") : LG(`hace ${m} min`, `${m} min ago`); };
async function loadAlertas() {
  clearTimeout(S.anT);
  let d;
  try { d = await api("api/alertas"); } catch (e) { $("#alView").innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  S.al = d; renderAlertas();
  S.anT = setTimeout(() => { if (S.tab === "prog" && S.progSub === "alertas" && !document.hidden) loadAlertas(); }, 60000);
}
function renderAlertas() {
  const d = S.al, u = AL_U(d.imperial), act = d.activas, algo = act.clima || act.pronostico || act.sismos;
  $("#alCnt").textContent = algo ? "●" : "";
  const chip = (on, t) => `<span class="chip ${on ? "ok" : ""}">${on ? "✓" : "○"} ${t}</span>`;
  let h = "";
  if (!d.configurado) h += `<div class="note warn">${LG("Primero pon la ubicación en Ajustes → Clima: sin ella no hay alertas.", "First set the location in Settings → Weather: without it there are no alerts.")}</div>`;
  else if (!algo) h += `<div class="note">${LG("Las alertas están apagadas.", "Alerts are off.")} ${isAdmin() ? LG("Enciéndelas en Ajustes → Alertas.", "Turn them on in Settings → Alerts.") : LG("El administrador las enciende en Ajustes → Alertas.", "The administrator turns them on in Settings → Alerts.")}</div>`;
  h += `<div class="row gap wrap al-top">${chip(act.clima, LG("Clima de este momento", "Current weather"))}${chip(act.pronostico, LG("Pronóstico", "Forecast"))}${chip(act.sismos, LG("Sismos", "Earthquakes"))}
    <span class="muted">${LG("Clima y pronóstico solo de", "Weather and forecast only from")} ${esc(d.horario[0])} ${LG("a", "to")} ${esc(d.horario[1])}</span>
    ${puedeAnunciar() && d.configurado ? `<button type="button" class="btn sm" id="btnAlRevisar">↻ ${LG("Revisar ahora", "Check now")}</button>` : ""}</div>`;
  // Clima de este momento
  const c = d.clima, lec = c.lectura || {};
  const filas = (c.evaluacion || []).map((x) => `<tr class="${x.alerta ? "al-on" : ""}"><td>${esc(alN(x.nombre))}</td><td>${alNum(x.valor)} ${u[AL_TIPO_U[x.tipo]] || ""}</td>
    <td class="muted">${x.tipo === "frio" ? "≤" : "≥"} ${alNum(x.umbral)}</td><td>${x.alerta ? `<span class="chip warn">⚠ ${LG("pasó el límite", "over the limit")}</span>` : `<span class="chip ok">${LG("normal", "normal")}</span>`}</td></tr>`).join("");
  h += `<div class="cards al-cards"><div class="card"><h3>🌬 ${LG("Clima de este momento", "Current weather")}${d.lugar ? ` · <span translate="no">${esc(d.lugar)}</span>` : ""}</h3>
    ${c.error ? `<p class="note warn">⚠ ${esc(c.error)}</p>` : ""}
    ${lec.temp != null || lec.viento != null ? `<p class="al-lec">🌡 ${alNum(lec.temp)} ${u.temp} · 💧 ${alNum(lec.humedad, 0)} % · 🌬 ${alNum(lec.viento)} ${u.vel} (${LG("rachas", "gusts")} ${alNum(lec.racha)}) · ${alNum(lec.presion)} ${u.presion}${c.presion_3h != null && Math.abs(c.presion_3h) >= 0.05 ? ` (${c.presion_3h > 0 ? "▼" : "▲"} ${alNum(Math.abs(c.presion_3h))} ${LG("en 3 h", "in 3 h")})` : ""} · ☔ ${alNum(lec.lluvia)} ${u.lluvia}</p>` : ""}
    ${filas ? `<table class="al-tabla"><tbody>${filas}</tbody></table>` : `<p class="muted">${act.clima ? LG("Todavía no se revisa.", "Not checked yet.") : LG("Apagado.", "Off.")}</p>`}
    <p class="meta muted">${c.fuente ? LG("Fuente", "Source") + ": " + esc(c.fuente) + " · " : ""}${LG("Revisado", "Checked")} ${alHace(c.revisado)}</p></div>`;
  // Pronóstico
  const pr = d.pronostico || [];
  h += `<div class="card"><h3>⛈ ${LG("Pronóstico", "Forecast")}</h3>${!act.pronostico ? `<p class="muted">${LG("Apagado.", "Off.")}</p>` : !pr.length ? `<p class="muted">${LG("Nada fuera de lo normal en las próximas horas.", "Nothing out of the ordinary in the coming hours.")}</p>`
    : pr.map((p) => `<div class="al-ev"><b>${esc(alN(p.nombre))}</b> · ${anFecha(p.desde)} → ${(p.hasta || "").slice(11)}
      <div class="muted" translate="no">«${esc(p.texto)}»</div>
      <small class="muted">${LG("Avisos", "Alerts")}: ${p.avisos.map((a) => anFecha(a).slice(-5)).join(", ")} · ${LG(`ya salieron ${p.hechos}`, `${p.hechos} sent`)}</small></div>`).join("")}</div>`;
  // Sismos
  const sm = d.sismos, NIV = { cerca: LG("cercano", "nearby"), region: LG("región", "region"), mundo: LG("mundo", "world") };
  h += `<div class="card"><h3>🌎 ${LG("Sismos que cumplen tus límites (últimas 24 h)", "Earthquakes within your limits (last 24 h)")}</h3>
    ${sm.error ? `<p class="note warn">⚠ ${esc(sm.error)}</p>` : ""}
    ${!act.sismos && !sm.revisado ? `<p class="muted">${LG("Apagado.", "Off.")}</p>` : !sm.lista.length ? `<p class="muted">${LG("Ninguno.", "None.")}</p>`
    : `<table class="al-tabla"><tbody>${sm.lista.map((s) => `<tr><td><b>M${s.mag.toFixed(1)}</b></td><td translate="no">${esc(LG((s.lugar_es || s.lugar).replace(/^(en|a) /, ""), s.lugar))}${s.dist != null ? ` <span class="muted">· ${s.dist.toLocaleString()} km</span>` : ""}</td>
      <td class="muted">${new Date(s.t * 1000).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td><td><span class="chip">${NIV[s.nivel]}</span>${s.avisado ? ` <span class="chip ok">✓ ${LG("avisado", "announced")}</span>` : ""}</td></tr>`).join("")}</tbody></table>`}
    <p class="meta muted">USGS · ${LG("Revisado", "Checked")} ${alHace(sm.revisado)}</p></div></div>`;
  // Historial
  const hi = d.historial || [];
  h += `<details class="an-logwrap" ${hi.length ? "" : "hidden"}><summary>${LG("Alertas enviadas", "Alerts sent")} (${hi.length})</summary><div>${hi.map((x) => `<div class="an-log-row ${x.pausa ? "" : "ok"}"><span class="when">${anFecha(x.cuando)}</span><b translate="no">${esc(x.nombre)}</b>${x.pausa ? ` <span class="chip">⏸ ${LG("no salió: en pausa", "not sent: paused")} «${esc(x.pausa)}»</span>` : ""}<small class="muted" translate="no">${esc(x.texto)}</small></div>`).join("")}</div></details>
    <p class="muted al-nota">ⓘ ${LG("Si una alerta sale, queda también en la bitácora de anuncios (✓ salió, ⚠ canal ocupado, ✗ error).", "When an alert goes out it is also in the announcement log (✓ went out, ⚠ channel busy, ✗ error).")}</p>`;
  const abierto = $("#alView details") && $("#alView details").open;
  $("#alView").innerHTML = h;
  if (abierto && $("#alView details")) $("#alView details").open = true;
  const rb = $("#btnAlRevisar");
  if (rb) rb.onclick = async () => {
    busy(rb, true, LG("Revisando…", "Checking…"));
    try { S.al = await api("api/alertas/revisar", { method: "POST" }); renderAlertas(); } catch (e) { toast(e.message, true); busy(rb, false); }
  };
}

/* ── Ajustes → Alertas ───────────────────────────────────────────────────── */
async function loadAlertasSet() {
  const imp = S.cfg && S.cfg.wx_unidades === "imperial", u = AL_U(imp);
  $$("#setForm .al-u").forEach((x) => (x.textContent = u[x.dataset.u] || ""));
  $("#alSinUbic").classList.toggle("hidden", !!(S.cfg && S.cfg.wx_lat && S.cfg.wx_lon));
  try { S.alEj = (await api("api/alertas")).ejemplos; } catch {}
}
$("#btnAlEj").onclick = async () => {
  const b = $("#btnAlEj"), t = (S.alEj || {})[$("#alEjTipo").value]; if (!t) return;
  busy(b, true, LG("Generando…", "Generating…"));
  try {
    const r = await api("api/anuncios/voz", { method: "POST", json: { texto: t } });
    const au = $("#alEjAudio"); au.src = r.url; au.classList.remove("hidden"); au.play().catch(() => {});
  } catch (e) { toast(e.message, true); } finally { busy(b, false); }
};

/* ── Ajustes → Avisos de conexión (conexaviso.py) ────────────────────────────
   Las casillas y frases se guardan con la barra de Ajustes; aquí, los ejemplos, ▶ escuchar y
   el anuncio robótico de ASL (telemdefault), que cambia rpt.conf y se aplica al reiniciar Asterisk. */
async function loadCxa() {
  let d;
  try { d = await api("api/conexion-avisos"); } catch (e) { $("#cxaTelem").textContent = e.message; return; }
  S.cxa = d;
  for (const ev of ["entrante", "saliente", "desconexion"]) {
    const inp = $(`#setForm [name="cxa_frase_${ev}"]`);
    inp.placeholder = d.fabrica[ev];
    $(`.cxa-ev[data-ev="${ev}"] .cxa-ej`).textContent = LG("Así queda: ", "Result: ") + "«" + d.ejemplos[ev].texto + "»";
  }
  renderCxaTelem(d.telemetria);
}
function renderCxaTelem(t) {
  const box = $("#cxaTelem");
  if (!t || !t.disponible) { box.innerHTML = esc((t && t.motivo) || ""); return; }
  const donde = t.seccion && t.seccion !== t.nodo ? LG(` (viene de la plantilla [${t.seccion}])`, ` (from template [${t.seccion}])`) : "";
  box.innerHTML = `<p style="margin:0 0 8px">${LG("Es la telemetría de app_rpt: «node 2 0 0 0 connected to node…». ", "It's app_rpt's telemetry: «node 2 0 0 0 connected to node…». ")}
      ${t.apagado ? LG("<b>Está apagada</b> en este nodo (telemdefault = 0).", "<b>It's off</b> on this node (telemdefault = 0).")
        : LG(`<b>Está encendida</b>: telemdefault = ${esc(t.valor)}${esc(donde)}.`, `<b>It's on</b>: telemdefault = ${esc(t.valor)}${esc(donde)}.`)}
      ${LG("Al apagarla también se callan las confirmaciones de los comandos DTMF y los anuncios de otros nodos enlazados no cambian (eso lo decide cada nodo).", "Turning it off also silences DTMF command confirmations; what other linked nodes announce doesn't change (each node decides).")}</p>
    <button type="button" class="btn sm ${t.apagado ? "" : "danger"}" id="cxaTelemBtn">${t.apagado ? LG("Regresar el anuncio de ASL", "Bring back the ASL announcement") : LG("Apagar el anuncio de ASL", "Turn off the ASL announcement")}</button>
    <small class="muted" style="display:block;margin-top:6px">${LG("Cambia rpt.conf (se guarda una copia antes) y funciona al reiniciar Asterisk.", "Changes rpt.conf (a copy is saved first) and works after Asterisk restarts.")}</small>`;
  $("#cxaTelemBtn").onclick = async () => {
    const apagar = !t.apagado;
    try {
      const r = await run(() => api("api/conexion-avisos/telemetria", { method: "POST", json: { apagar } }),
        apagar ? LG("Anuncio de ASL apagado en rpt.conf", "ASL announcement turned off in rpt.conf") : LG("Anuncio de ASL regresado en rpt.conf", "ASL announcement restored in rpt.conf"));
      renderCxaTelem(r.telemetria);
      ofrecerAplicar(apagar ? LG("Apagar el anuncio de ASL", "Turning off the ASL announcement") : LG("Regresar el anuncio de ASL", "Restoring the ASL announcement"));
    } catch {}
  };
}
$("#setForm").addEventListener("input", (e) => {
  const m = (e.target.name || "").match(/^cxa_frase_(\w+)$/);
  if (!m) return;
  clearTimeout(S.cxaT);
  S.cxaT = setTimeout(async () => {
    const ej = $(`.cxa-ev[data-ev="${m[1]}"] .cxa-ej`);
    try { const r = await api("api/conexion-avisos/ejemplo", { method: "POST", json: { evento: m[1], frase: e.target.value } }); ej.textContent = LG("Así queda: ", "Result: ") + "«" + r.texto + "»"; ej.classList.remove("err"); }
    catch (err) { ej.textContent = err.message; ej.classList.add("err"); }
  }, 400);
});
$("#setForm").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-cxa-oir]"); if (!b) return;
  const ev = b.dataset.cxaOir;
  busy(b, true, "…");
  try {
    const r = await api("api/conexion-avisos/ejemplo", { method: "POST", json: { evento: ev, frase: $(`#setForm [name="cxa_frase_${ev}"]`).value, oir: true } });
    const a = $("#cxaAudio"); a.src = r.url; a.play().catch(() => {});
  } catch (err) { toast(err.message, true); }
  finally { busy(b, false); }
});
/* ── Ajustes → DTMF (funciones de rpt.conf) ──────────────────────────────── */
const DTMF_TIPOS = [["cmd", "Ejecutar un comando o script", "Run a command or script"], ["ilink", "Enlaces (conectar, desconectar…)", "Links (connect, disconnect…)"],
  ["status", "Información (ID, hora, versión…)", "Information (ID, time, version…)"], ["cop", "Operación del nodo", "Node operation"],
  ["macro", "Macro", "Macro"], ["localplay", "Reproducir un audio (solo local)", "Play an audio file (local only)"],
  ["playback", "Reproducir un audio (también a los enlaces)", "Play an audio file (also to links)"],
  ["autopatchup", "Autopatch: descolgar", "Autopatch: off hook"], ["autopatchdn", "Autopatch: colgar", "Autopatch: hang up"], ["remote", "Base remota", "Remote base"]];
const DTMF_EN = {
  "Desconecta un enlace (marca después el número de nodo)": "Disconnects a link (dial the node number after it)", "Conecta un nodo solo en monitor (marca después el número)": "Connects a node in monitor only (dial the number after it)",
  "Conecta un nodo en transceptor (marca después el número)": "Connects a node in transceive (dial the number after it)", "Entra al modo de comandos de un enlace": "Enters command mode on a link",
  "Dice el estado del sistema (enlaces)": "Says the system status (links)", "Desconecta todos los enlaces": "Disconnects all links", "Dice el último nodo que transmitió": "Says the last node that keyed up",
  "Conecta un nodo en monitor local (marca después el número)": "Connects a node in local monitor (dial the number after it)", "Dice el estado completo (todos los nodos)": "Says the full status (all nodes)",
  "Identificación (a toda la red)": "ID (whole network)", "Dice la hora (a toda la red)": "Says the time (whole network)", "Dice la versión (a toda la red)": "Says the version (whole network)",
  "Identificación (solo local)": "ID (local only)", "Dice la hora (solo local)": "Says the time (local only)", "Dice la versión (solo local)": "Says the version (local only)",
  "Dice el último usuario de DTMF (a toda la red)": "Says the last DTMF user (whole network)", "Dice la ubicación GPS (a toda la red)": "Says the GPS location (whole network)",
  "Descuelga el autopatch (llamada telefónica)": "Autopatch off hook (phone call)", "Cuelga el autopatch": "Autopatch hang up", "Loro una vez (graba y repite)": "Parrot once (records and repeats)",
  "Macro (marca después el número de la macro)": "Macro (dial the macro number after it)",
  "Manda un mensaje de texto": "Sends a text message",
  "Desconecta los enlaces RANGER": "Disconnects RANGER links",
  "Desconecta un enlace permanente (marca después el número)": "Disconnects a permanent link (dial the number after it)",
  "Conecta permanente en monitor (marca después el número)": "Permanently connects in monitor (dial the number after it)",
  "Conecta permanente en transceptor (marca después el número)": "Permanently connects in transceive (dial the number after it)",
  "Reconecta los enlaces que se desconectaron con «desconectar todos»": "Reconnects the links dropped with «disconnect all»",
  "Conecta permanente en monitor local (marca después el número)": "Permanently connects in local monitor (dial the number after it)",
  "Dice la ubicación GPS (solo local)": "Says the GPS location (local only)",
  "Dice el último usuario de DTMF (solo local)": "Says the last DTMF user (local only)",
  "Reinicio del sistema (warm boot)": "System warm boot",
  "Habilita el sistema": "Enables the system",
  "Deshabilita el sistema": "Disables the system",
  "Tono de prueba (prende/apaga)": "Test tone (on/off)",
  "Muestra las variables del sistema": "Dumps system variables",
  "PTT (modo teléfono)": "PTT (phone mode)",
  "Habilita el límite de tiempo de transmisión": "Enables the time-out timer",
  "Deshabilita el límite de tiempo de transmisión": "Disables the time-out timer",
  "Habilita el autopatch": "Enables autopatch",
  "Deshabilita el autopatch": "Disables autopatch",
  "Habilita los enlaces": "Enables links",
  "Deshabilita los enlaces": "Disables links",
  "Dice el estado del sistema": "Says the system state",
  "Cambia el estado del sistema": "Changes the system state",
  "Habilita el programador": "Enables the scheduler",
  "Deshabilita el programador": "Disables the scheduler",
  "Habilita las funciones de usuario": "Enables user functions",
  "Deshabilita las funciones de usuario": "Disables user functions",
  "Cola de transmisión alterna": "Alternate hang time",
  "Cola de transmisión normal": "Standard hang time",
  "Habilita el loro (parrot)": "Enables parrot",
  "Deshabilita el loro (parrot)": "Disables parrot",
  "Loro una vez": "Parrot once",
  "Vacía la cola de telemetría": "Flushes the telemetry queue",
  "Prueba de tonos DTMF": "DTMF touch-tone test",
  "Deshabilita la telemetría local": "Disables local telemetry",
  "Habilita la telemetría local": "Enables local telemetry",
  "Telemetría local apagada": "Local telemetry off",
  "Telemetría local encendida": "Local telemetry on",
  "Anuncio de EchoLink": "EchoLink announcement",
  "No acepta conexiones entrantes": "Refuses incoming connections",
  "Acepta conexiones entrantes": "Accepts incoming connections",
  "Atajo de ASLSCAN": "ASLSCAN shortcut",
  "Dice la ubicación GPS (a toda la red)": "Says the GPS location (whole network)",
};
const dtmfQue = (t) => LG(t, DTMF_EN[t] || t.replace(/^Ejecuta /, "Runs ").replace(/^Reproduce el audio /, "Plays ").replace(/^Ejecuta la macro /, "Runs macro "));
async function loadDtmf() {
  const box = $("#dtmfBox");
  let st;
  try { st = await api("api/dtmf"); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  S.dtmf = st; renderDtmf();
  if (st.aplicando && st.aplicando.estado === "aplicando") setTimeout(() => { if (S.setSec === "dtmf") loadDtmf(); }, 3000);
}
function renderDtmf() {
  const box = $("#dtmfBox"), st = S.dtmf;
  if (!st.disponible) { box.innerHTML = `<p class="muted">${esc(st.motivo || "")}</p>`; return; }
  const ap = st.aplicando || {}, fc = st.funcchar || "*";
  let h = "";
  if (ap.estado === "aplicando") h += `<div class="upd-box new"><b>⏳ ${esc(ap.mensaje)}</b><div class="muted" style="font-size:.84rem">${LG("Los enlaces se cortan unos segundos y se reconectan solos.", "Links drop for a few seconds and reconnect by themselves.")}</div></div>`;
  else if (st.pendiente) h += `<div class="upd-box new"><div class="upd-head"><div><b>⚠ ${LG("Hay cambios guardados en rpt.conf que todavía no se aplican", "There are saved changes in rpt.conf not applied yet")}</b>
      <div class="muted" style="font-size:.84rem">${LG("Los códigos nuevos funcionan cuando Asterisk se reinicia. Los enlaces se cortan unos segundos y se reconectan solos.", "New codes work once Asterisk restarts. Links drop for a few seconds and reconnect by themselves.")}</div></div>
      ${st.puede_aplicar ? `<button type="button" class="btn sm primary" id="btnDtmfAplicar">${LG("Aplicar ahora (reinicia Asterisk)", "Apply now (restarts Asterisk)")}</button>` : `<span class="muted">${LG("Reinicia Asterisk desde la terminal del nodo (HamVOIP: astres.sh · ASL3: sudo systemctl restart asterisk)", "Restart Asterisk from the node's terminal (HamVOIP: astres.sh · ASL3: sudo systemctl restart asterisk)")}</span>`}</div></div>`;
  else if (ap.estado === "ok" || ap.estado === "error") h += `<div class="upd-box${ap.estado === "error" ? " new" : ""}"><b>${ap.estado === "ok" ? "✅" : "❌"} ${esc(ap.mensaje)}</b></div>`;
  const notas = [];
  if (st.link_functions === st.seccion) notas.push(LG("Estos códigos también se pueden marcar desde un nodo enlazado (link_functions usa la misma sección).", "These codes can also be dialed from a linked node (link_functions uses the same section)."));
  if (st.compartida.length) notas.push(LG(`La sección [${st.seccion}] también la usa el nodo ${st.compartida.join(", ")}: los cambios valen para todos.`, `Section [${st.seccion}] is also used by node ${st.compartida.join(", ")}: changes apply to all of them.`));
  h += `<p class="muted dtmf-sec">${LG("Sección del nodo", "Node section")}: <code translate="no">[${esc(st.seccion)}]</code>${st.plantillas.length ? ` · ${LG("plantilla", "template")}: <code translate="no">[${st.plantillas.map(esc).join("], [")}]</code>` : ""}${notas.length ? "<br>ⓘ " + notas.join("<br>ⓘ ") : ""}</p>`;
  // Atajos de ASLSCAN
  const at = st.atajos || {};
  h += `<div class="card dtmf-atajos"><h3>☎ ${LG("Atajos de ASLSCAN", "ASLSCAN shortcuts")}</h3>
    <div class="grid2"><label>🌤 ${LG("Clima ahora (reporte del clima)", "Weather now (weather report)")}<div class="dtmf-cod"><span>${esc(fc)}</span><input id="dtmfClima" value="${esc(at.clima || "")}" maxlength="8" placeholder="${LG("sin código", "no code")}" spellcheck="false" autocapitalize="characters"></div></label>
      <label>🌎 ${LG("Sismos recientes (últimas 24 h)", "Recent earthquakes (last 24 h)")}<div class="dtmf-cod"><span>${esc(fc)}</span><input id="dtmfSismos" value="${esc(at.sismos || "")}" maxlength="8" placeholder="${LG("sin código", "no code")}" spellcheck="false" autocapitalize="characters"></div></label></div>
    <div class="row gap wrap"><button type="button" class="btn sm primary" id="btnDtmfAtajos">${LG("Guardar atajos", "Save shortcuts")}</button>
      <small class="muted">${LG("Los sismos usan los límites de Ajustes → Alertas. Un anuncio recibe su código en su editor (Programación → Anuncios).", "Earthquakes use the limits in Settings → Alerts. An announcement gets its code in its editor (Schedule → Announcements).")}</small></div>
    ${(at.anuncios || []).length ? `<p class="muted dtmf-an">📢 ${at.anuncios.map((a) => `<b>${esc(fc + a.dtmf)}</b> <span translate="no">${esc(a.nombre)}</span>`).join(" · ")}</p>` : ""}</div>`;
  // Tabla
  const q = (S.dtmfQ || "").toLowerCase();
  const filas = st.comandos.filter((c) => !q || (c.codigo + " " + c.que + " " + c.valor + " " + c.comentario).toLowerCase().includes(q));
  h += `<div class="row gap wrap dtmf-barra"><input id="dtmfBuscar" placeholder="${LG("Buscar código o función…", "Search code or function…")}" value="${esc(S.dtmfQ || "")}"><button type="button" class="btn sm primary" id="btnDtmfNuevo">＋ ${LG("Agregar comando", "Add command")}</button></div>
    <div class="dtmf-lista">${filas.map((c) => `<div class="dtmf-fila ${c.propio ? "propio" : ""}">
      <div class="dtmf-codigo" translate="no">${esc(fc + c.codigo)}</div>
      <div class="dtmf-que"><b>${esc(dtmfQue(c.que))}</b>
        <div class="muted" translate="no"><code>${esc(c.valor)}</code>${c.comentario && !c.aslscan ? " · " + esc(c.comentario) : ""}</div>
        <div class="dtmf-chips">${c.aslscan ? `<span class="chip asl">ASLSCAN</span>` : c.propio ? `<span class="chip ok">${LG("este nodo", "this node")}</span>` : `<span class="chip">${LG("plantilla", "template")}</span>`}
          ${c.reemplaza ? `<span class="chip warn" title="${esc(c.reemplaza)}">${LG("reemplaza a la plantilla", "overrides the template")}</span>` : ""}
          ${c.cuidado ? `<span class="chip warn">⚠ ${LG("con cuidado", "careful")}</span>` : ""}
          ${c.choca ? `<span class="chip warn">⚠ ${LG("choca con", "clashes with")} ${esc(fc + c.choca)}</span>` : ""}</div></div>
      <div class="dtmf-acc"><button type="button" class="btn sm" data-dprobar="${esc(c.codigo)}" title="${LG("Ejecutarlo como si lo marcaran desde el radio", "Run it as if dialed from the radio")}">▶ ${LG("Probar", "Test")}</button>
        ${c.propio && !c.aslscan ? `<button type="button" class="btn sm" data-deditar="${esc(c.codigo)}" title="${LG("Editar", "Edit")}">✏️</button><button type="button" class="btn sm ghost" data-dborrar="${esc(c.codigo)}" title="${LG("Borrar", "Delete")}">🗑</button>`
          : !c.propio ? `<button type="button" class="btn sm ghost" data-dreemplazar="${esc(c.codigo)}" title="${LG("Poner otra función con este código en tu nodo", "Put another function with this code in your node")}">✏️</button>` : ""}</div></div>`).join("") || `<p class="muted">${LG("Nada coincide.", "Nothing matches.")}</p>`}</div>`;
  const foco = document.activeElement && document.activeElement.id === "dtmfBuscar";
  box.innerHTML = h;
  if (foco) { const i = $("#dtmfBuscar"); i.focus(); i.selectionStart = i.selectionEnd = i.value.length; }
}
function dtmfEditor(c, reemplazar) {
  const st = S.dtmf, fc = st.funcchar || "*", nuevo = !c || reemplazar;
  const partes = c ? c.valor.split(",") : ["cmd"], tipo0 = (partes[0] || "cmd").toLowerCase(), args0 = partes.slice(1).join(",");
  const cat = st.catalogo || {};
  openModal(reemplazar ? LG(`Cambiar ${fc}${c.codigo} en tu nodo`, `Change ${fc}${c.codigo} in your node`) : nuevo ? LG("Agregar comando DTMF", "Add DTMF command") : LG(`Editar ${fc}${c.codigo}`, `Edit ${fc}${c.codigo}`), `<form id="dtmfForm" autocomplete="off">
    ${reemplazar ? `<p class="muted">${LG(`En la plantilla [${esc(c.origen)}] ${fc}${esc(c.codigo)} hace: «${esc(dtmfQue(c.que))}». Lo que pongas aquí lo reemplaza solo en tu nodo; la plantilla no se toca.`, `In template [${esc(c.origen)}] ${fc}${esc(c.codigo)} does: «${esc(dtmfQue(c.que))}». What you put here replaces it only in your node; the template isn't touched.`)}</p>` : ""}
    <label>${LG("Código", "Code")}<div class="dtmf-cod"><span>${esc(fc)}</span><input name="codigo" value="${esc(c ? c.codigo : "")}" maxlength="8" required spellcheck="false" autocapitalize="characters" ${reemplazar ? "readonly" : ""}></div><small>${LG("Teclas 0-9 y A-D, hasta 8. No puede ser el principio de otro código ni al revés (*8 chocaría con *81).", "Keys 0-9 and A-D, up to 8. It can't be the start of another code or the other way around (*8 would clash with *81).")}</small></label>
    <label>${LG("Qué hace", "What it does")}<select name="tipo">${DTMF_TIPOS.map(([v, es, en]) => `<option value="${v}" ${v === tipo0 ? "selected" : ""}>${esc(LG(es, en))}</option>`).join("")}</select></label>
    <div id="dtmfArgs"></div>
    <label>${LG("Comentario (opcional)", "Comment (optional)")}<input name="comentario" maxlength="120" value="${esc(c && !reemplazar ? c.comentario : "")}"></label>
    <div class="modal-actions"><button type="button" class="btn" id="dtmfCancel">${LG("Cancelar", "Cancel")}</button><button class="btn primary">${LG("Guardar en rpt.conf", "Save to rpt.conf")}</button></div></form>`);
  const f = $("#dtmfForm");
  const pinta = (tipo, args) => {
    const opts = cat[tipo];
    let html;
    if (opts) {
      const num = (args || "").split(",")[0];
      html = `<label>${LG("Función", "Function")}<select name="args">${Object.entries(opts).map(([k, v]) => `<option value="${k}" ${k === num ? "selected" : ""}>${tipo} ${k} · ${esc(dtmfQue(v))}</option>`).join("")}
        ${num && !opts[num] ? `<option value="${esc(args)}" selected>${esc(args)}</option>` : ""}</select></label>`;
    } else if (tipo === "cmd") html = `<label>${LG("Comando o script", "Command or script")}<input name="args" value="${esc(args || "")}" placeholder="/usr/local/sbin/saytime.pl ${esc(st.nodo)}" spellcheck="false"><small>${LG("Se ejecuta con el usuario de Asterisk. Sin «;».", "It runs as the Asterisk user. No «;».")}</small></label>`;
    else if (tipo === "localplay" || tipo === "playback") html = `<label>${LG("Audio (ruta sin extensión)", "Audio (path without extension)")}<input name="args" value="${esc(args || "")}" placeholder="/var/lib/asterisk/sounds/custom/aviso" spellcheck="false"></label>`;
    else html = `<label>${LG("Opciones (opcional)", "Options (optional)")}<input name="args" value="${esc(args || "")}" spellcheck="false"></label>`;
    $("#dtmfArgs").innerHTML = html;
  };
  pinta(tipo0, args0);
  f.tipo.onchange = () => pinta(f.tipo.value, "");
  $("#dtmfCancel").onclick = closeModal;
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await run(() => api("api/dtmf", { method: "POST", json: { codigo: f.codigo.value, tipo: f.tipo.value, args: f.args ? f.args.value : "",
        comentario: f.comentario.value, antes: c && !reemplazar ? c.codigo : "" } }), LG("Guardado en rpt.conf", "Saved to rpt.conf"));
      closeModal(); S.dtmf = r.estado; renderDtmf(); ofrecerAplicar(LG("El comando DTMF", "The DTMF command"));
    } catch {}
  };
}
$("#dtmfBox").addEventListener("input", (e) => { if (e.target.id === "dtmfBuscar") { S.dtmfQ = e.target.value; renderDtmf(); } });
$("#dtmfBox").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const st = S.dtmf, fc = st.funcchar || "*", cod = b.dataset.dprobar || b.dataset.deditar || b.dataset.dborrar || b.dataset.dreemplazar;
  const c = st.comandos.find((x) => x.codigo === cod);
  if (b.id === "btnDtmfNuevo") return dtmfEditor(null);
  if (b.dataset.deditar) return dtmfEditor(c);
  if (b.dataset.dreemplazar) return dtmfEditor(c, true);
  if (b.dataset.dborrar) {
    if (!(await confirmBox(LG(`¿Borrar ${fc}${cod} («${dtmfQue(c.que)}») de rpt.conf? Se guarda una copia antes.`, `Delete ${fc}${cod} («${dtmfQue(c.que)}») from rpt.conf? A copy is saved first.`), LG("Borrar", "Delete")))) return;
    try { const r = await run(() => api("api/dtmf/" + encodeURIComponent(cod), { method: "DELETE" }), LG("Borrado de rpt.conf", "Deleted from rpt.conf")); S.dtmf = r.estado; renderDtmf(); ofrecerAplicar(LG("El borrado del código", "Deleting the code")); } catch {}
    return;
  }
  if (b.dataset.dprobar) {
    if (!(await confirmBox(LG(`Se va a ejecutar ${fc}${cod} («${dtmfQue(c.que)}») como si lo marcaran desde el radio${c.cuidado ? ". ⚠ Este comando puede afectar el nodo" : ""}. Si es nuevo y no has aplicado los cambios, Asterisk todavía no lo conoce. ¿Continuar?`,
      `${fc}${cod} («${dtmfQue(c.que)}») will run as if dialed from the radio${c.cuidado ? ". ⚠ This command can affect the node" : ""}. If it's new and you haven't applied the changes, Asterisk doesn't know it yet. Continue?`), LG("Ejecutar", "Run")))) return;
    try { await run(() => api("api/dtmf/probar", { method: "POST", json: { codigo: cod } }), LG(`${fc}${cod} enviado al nodo`, `${fc}${cod} sent to the node`)); } catch {}
    return;
  }
  if (b.id === "btnDtmfAtajos") {
    try { const r = await run(() => api("api/dtmf/atajos", { method: "POST", json: { clima: $("#dtmfClima").value, sismos: $("#dtmfSismos").value } }), LG("Atajos guardados", "Shortcuts saved")); S.dtmf = r.estado; renderDtmf(); ofrecerAplicar(LG("El atajo DTMF", "The DTMF shortcut")); } catch {}
    return;
  }
  if (b.id === "btnDtmfAplicar") {
    if (!(await confirmBox(LG("Se va a reiniciar Asterisk para que tome los comandos DTMF. Los enlaces se cortan unos segundos y se reconectan solos. Si el nodo no vuelve, se regresa la configuración anterior. ¿Continuar?",
      "Asterisk will restart to load the DTMF commands. Links drop for a few seconds and reconnect by themselves. If the node doesn't come back, the previous configuration is restored. Continue?"), LG("Reiniciar Asterisk", "Restart Asterisk")))) return;
    try { await api("api/dtmf/aplicar", { method: "POST" }); } catch (err) { return toast(err.message, true); }
    loadDtmf();
  }
});

const PRON_VOZ = "api/anuncios/voz";      // dónde se oye la prueba
/* ── Ajustes → Voz: diccionario de pronunciación ─────────────────────────────
   «Escrito» → «Cómo se dice». Se edita aquí y se guarda con su propio botón;
   las pruebas usan la lista tal como está en pantalla, aunque no se haya guardado. */
const pronLimpia = () => (S.pron ? S.pron.lista : []).map((x) => ({ e: (x.e || "").trim().replace(/\s+/g, " "), d: (x.d || "").trim().replace(/\s+/g, " "), i: !!x.i })).filter((x) => x.e || x.d);
const pronSucio = () => S.pron && JSON.stringify(pronLimpia()) !== S.pron.guardada;
async function loadPron() {
  const box = $("#pronBox"); if (!box) return;
  try {
    const r = await api("api/pronuncia");
    S.pron = { lista: r.lista.map((x) => ({ e: x.e, d: x.d, i: !!x.i })), guardada: JSON.stringify(r.lista), max: r.max };
  } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  box.innerHTML = `<h3>${LG("Diccionario de pronunciación", "Pronunciation dictionary")}</h3>
    <p class="muted pron-ayuda">${LG("Cómo debe decir la voz las siglas y palabras difíciles. Se aplica a todo lo que dice la voz (secciones, anuncios y pruebas); lo escrito no cambia. Solo palabras completas y primero los términos más largos.",
      "How the voice should say acronyms and tricky words. It applies to everything the voice says (sections, announcements and tests); what's written doesn't change. Whole words only, longest terms first.")}
      <b>Aa</b> = ${LG("ignorar mayúsculas (si no está marcada, «WSPR» cambia pero «wspr» no)", "ignore case (unchecked: «WSPR» changes but «wspr» doesn't)")}.</p>
    <div class="pron-head" aria-hidden="true"><span>${LG("Escrito", "Written")}</span><span>${LG("Cómo se dice", "How it's said")}</span><span title="${LG("Ignorar mayúsculas", "Ignore case")}">Aa</span><span></span></div>
    <div id="pronRows"></div>
    <div class="row gap wrap pron-acc">
      <button type="button" class="btn sm" id="pronAdd">＋ ${LG("Agregar", "Add")}</button>
      <button type="button" class="btn sm" id="pronPaste">📋 ${LG("Pegar lista", "Paste list")}</button>
      <button type="button" class="btn sm" id="pronCopy">⧉ ${LG("Copiar lista", "Copy list")}</button>
      <span class="muted" id="pronCnt"></span>
    </div>
    <label>${LG("Probar un texto", "Try a text")}<input id="pronTest" value="${esc(S.pronTest || LG("Esta noche escuchamos WSPR y FT8 desde ON4KST.", "Tonight we listen to WSPR and FT8 from ON4KST."))}" spellcheck="false"></label>
    <div class="pron-out"><span class="muted">${LG("La voz recibe", "The voice gets")}:</span> <span id="pronOut" translate="no"></span></div>
    <div class="row gap wrap"><button type="button" class="btn sm" id="pronPlay">▶ ${LG("Escuchar", "Listen")}</button><audio id="pronAudio" class="hidden" controls></audio></div>
    <div class="row gap wrap pron-save"><button type="button" class="btn primary" id="pronSave">${LG("Guardar diccionario", "Save dictionary")}</button><span class="muted" id="pronMsg"></span></div>`;
  S.pron.lista.sort((a, b) => a.e.localeCompare(b.e, undefined, { sensitivity: "base" }));
  pronFilas(); pronProbar();
}
function pronFilas() {
  const l = S.pron.lista;
  $("#pronRows").innerHTML = l.length ? l.map((x, i) => `<div class="pron-row" data-i="${i}">
      <input data-k="e" value="${esc(x.e)}" maxlength="80" spellcheck="false" placeholder="${LG("p. ej. WSPR", "e.g. WSPR")}" translate="no">
      <input data-k="d" value="${esc(x.d)}" maxlength="200" spellcheck="false" placeholder="${LG("p. ej. uísper", "e.g. whisper")}" translate="no">
      <label class="pron-aa" title="${LG("Ignorar mayúsculas", "Ignore case")}"><input type="checkbox" data-k="i" ${x.i ? "checked" : ""}><span class="pron-aa-t">Aa</span></label>
      <span class="pron-btns"><button type="button" class="btn sm ghost" data-pplay="${i}" title="${LG("Escuchar este término", "Listen to this term")}">▶</button><button type="button" class="btn sm ghost" data-pdel="${i}" title="${LG("Quitar", "Remove")}">🗑</button></span>
    </div>`).join("")
    : `<p class="muted">${LG("Todavía no hay términos. Agrega uno o pega una lista.", "No terms yet. Add one or paste a list.")}</p>`;
  pronEstado();
}
function pronEstado() {
  const n = pronLimpia().length, sucio = pronSucio();
  $("#pronCnt").textContent = LG(`${n} de ${S.pron.max} términos`, `${n} of ${S.pron.max} terms`);
  $("#pronSave").disabled = !sucio;
  $("#pronMsg").textContent = sucio ? LG("Cambios sin guardar", "Unsaved changes") : "";
}
let pronT = null;
function pronProbar() {
  clearTimeout(pronT);
  pronT = setTimeout(async () => {
    const t = $("#pronTest"); if (!t) return;
    S.pronTest = t.value;
    try {
      const r = await api("api/pronuncia/probar", { method: "POST", json: { texto: t.value, diccionario: pronLimpia() } });
      $("#pronOut").innerHTML = `«${esc(r.texto)}»` + (r.usados.length ? ` <span class="muted">· ${LG("cambió", "changed")}: ${r.usados.map(esc).join(", ")}</span>` : "");
    } catch (e) { $("#pronOut").textContent = "⚠ " + e.message; }
  }, 300);
}
async function pronOir(texto, btn) {
  busy(btn, true, "…");
  try {
    const r = await api(PRON_VOZ, { method: "POST", json: { texto, diccionario: pronLimpia() } });
    const a = $("#pronAudio"); a.src = r.url; a.classList.remove("hidden"); a.play().catch(() => {});
  } catch (e) { toast(e.message, true); } finally { busy(btn, false); }
}
/* Lista en texto: «escrito = cómo se dice», y « | Aa» al final para ignorar mayúsculas */
function pronTexto(l) { return l.map((x) => `${x.e} = ${x.d}${x.i ? " | Aa" : ""}`).join("\n"); }
function pronLeer(txt) {
  const ok = [], mal = [];
  txt.split(/\r?\n/).forEach((linea, n) => {
    const s = linea.trim(); if (!s || s.startsWith("#")) return;
    let i = false, t = s;
    const m = t.match(/\s*\|\s*aa\s*$/i); if (m) { i = true; t = t.slice(0, m.index); }
    const p = t.match(/^(.+?)\s*(?:=|→|->|\t)\s*(.+)$/);
    if (!p || !p[1].trim() || !p[2].trim()) mal.push(`${n + 1}: ${s}`);
    else ok.push({ e: p[1].trim().replace(/\s+/g, " "), d: p[2].trim().replace(/\s+/g, " "), i });
  });
  return { ok, mal };
}
document.addEventListener("input", (e) => {
  if (!e.target.closest("#pronBox")) return;
  if (e.target.id === "pronTest") return pronProbar();
  const row = e.target.closest(".pron-row"); if (!row) return;
  const x = S.pron.lista[+row.dataset.i], k = e.target.dataset.k;
  if (k === "i") x.i = e.target.checked; else if (k) x[k] = e.target.value;
  pronEstado(); pronProbar();
});
document.addEventListener("change", (e) => {
  const c = e.target.closest("#pronBox .pron-row [data-k=i]"); if (!c) return;
  S.pron.lista[+c.closest(".pron-row").dataset.i].i = c.checked; pronEstado(); pronProbar();
});
// Enter en la tabla no debe mandar el formulario de Ajustes
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.closest("#pronBox") && e.target.tagName === "INPUT") e.preventDefault(); });
document.addEventListener("click", async (e) => {
  const b = e.target.closest("#pronBox button"); if (!b) return;
  if (b.id === "pronAdd") {
    if (pronLimpia().length >= S.pron.max) return toast(LG(`Máximo ${S.pron.max} términos`, `${S.pron.max} terms maximum`), true);
    S.pron.lista.push({ e: "", d: "", i: false }); pronFilas();
    const r = $$("#pronRows .pron-row"); r[r.length - 1].querySelector("input").focus();
    return;
  }
  if (b.dataset.pdel) { S.pron.lista.splice(+b.dataset.pdel, 1); pronFilas(); pronProbar(); return; }
  if (b.dataset.pplay) {
    const x = S.pron.lista[+b.dataset.pplay];
    if (!x.e.trim()) return;
    return pronOir(x.e, b);
  }
  if (b.id === "pronPlay") return pronOir($("#pronTest").value, b);
  if (b.id === "pronCopy") {
    const t = pronTexto(pronLimpia());
    try { await navigator.clipboard.writeText(t); toast(LG("Lista copiada", "List copied")); }
    catch {
      openModal(LG("Copiar lista", "Copy list"), `<textarea rows="12" readonly style="width:100%" id="pronCopiaTxt">${esc(t)}</textarea>
        <div class="modal-actions"><button type="button" class="btn" onclick="closeModal()">${LG("Cerrar", "Close")}</button></div>`);
      $("#pronCopiaTxt").select();
    }
    return;
  }
  if (b.id === "pronPaste") return pronPegar();
  if (b.id === "pronSave") {
    busy(b, true, LG("Guardando…", "Saving…"));
    try {
      const r = await api("api/pronuncia", { method: "PUT", json: { lista: pronLimpia() } });
      S.pron.lista = r.lista.map((x) => ({ e: x.e, d: x.d, i: !!x.i })); S.pron.guardada = JSON.stringify(r.lista); S.info = null;
      S.pron.lista.sort((p, q) => p.e.localeCompare(q.e, undefined, { sensitivity: "base" }));
      pronFilas();
      const rehace = r.secciones.length + r.anuncios.length;
      toast(LG("Diccionario guardado", "Dictionary saved") + (rehace ? " · " + (rehace === 1 ? LG("se vuelve a generar 1 voz", "1 voice is being regenerated") : LG(`se vuelven a generar ${rehace} voces`, `${rehace} voices are being regenerated`)) : ""));
      if (rehace) $("#pronMsg").textContent = LG("Volviendo a generar", "Regenerating") + ": " + r.secciones.concat(r.anuncios).join(", ");
    } catch (err) { toast(err.message, true); } finally { busy(b, false); pronEstado(); }
  }
});
function pronPegar() {
  openModal(LG("Pegar lista", "Paste list"), `<p class="muted" style="margin-top:0">${LG("Un término por renglón:", "One term per line:")} <code>WSPR = uísper</code> · ${LG("agrega", "add")} <code>| Aa</code> ${LG("al final para ignorar mayúsculas. Si un término ya existe, se reemplaza.", "at the end to ignore case. If a term already exists, it's replaced.")}</p>
    <textarea id="pronPegarTxt" rows="10" style="width:100%" spellcheck="false" placeholder="ON4KST = o ene cuatro ka ese te&#10;iGates = ai géits | Aa&#10;CTCSS = ce te ce ese ese"></textarea>
    <p class="muted" id="pronPegarRes"></p>
    <div class="modal-actions"><button type="button" class="btn" id="pronPegarNo">${LG("Cancelar", "Cancel")}</button><button type="button" class="btn primary" id="pronPegarSi" disabled>${LG("Agregar a la tabla", "Add to the table")}</button></div>`);
  const ta = $("#pronPegarTxt"), res = $("#pronPegarRes"), si = $("#pronPegarSi");
  let leido = { ok: [], mal: [] };
  ta.oninput = () => {
    leido = pronLeer(ta.value);
    const clave = (x) => (x.i ? x.e.toLowerCase() : x.e);
    const ya = new Map(pronLimpia().map((x) => [clave(x), x]));
    const nuevos = leido.ok.filter((x) => !ya.has(clave(x))).length, cambian = leido.ok.filter((x) => ya.has(clave(x)) && ya.get(clave(x)).d !== x.d).length;
    res.innerHTML = leido.ok.length || leido.mal.length ? `✅ ${LG(`${nuevos} nuevos`, `${nuevos} new`)} · ✏️ ${LG(`${cambian} cambian`, `${cambian} change`)}` +
      (leido.mal.length ? `<br>⚠ ${LG("No entendí estos renglones", "I didn't understand these lines")}:<br><code>${leido.mal.map(esc).join("<br>")}</code>` : "") : "";
    si.disabled = !leido.ok.length;
  };
  $("#pronPegarNo").onclick = closeModal;
  si.onclick = () => {
    const clave = (x) => (x.i ? x.e.toLowerCase() : x.e);
    for (const x of leido.ok) {
      const j = S.pron.lista.findIndex((y) => clave({ e: y.e.trim(), i: y.i }) === clave(x));
      if (j >= 0) S.pron.lista[j] = x; else S.pron.lista.push(x);
    }
    S.pron.lista = S.pron.lista.filter((x) => x.e.trim() || x.d.trim());
    if (S.pron.lista.length > S.pron.max) toast(LG(`Quedaron más de ${S.pron.max} términos: quita algunos antes de guardar`, `More than ${S.pron.max} terms: remove some before saving`), true);
    S.pron.lista.sort((p, q) => p.e.localeCompare(q.e, undefined, { sensitivity: "base" }));
    closeModal(); pronFilas(); pronProbar();
    toast(LG("Agregados a la tabla: falta guardar", "Added to the table: remember to save"));
  };
  setTimeout(() => ta.focus(), 30);
}

/* Diccionario en el editor: mismas reglas que pronuncia.py (palabras completas, primero lo más
   largo, mayúsculas exactas salvo «Aa»). Devuelve [{i, j, e, d}] con las posiciones en el texto. */
function pronMarcas(texto, lista) {
  if (!texto || !lista || !lista.length) return [];
  const terms = lista.slice().sort((a, b) => b.e.length - a.e.length);
  const mapa = new Map();
  for (const t of terms) { const k = t.e.toLowerCase(); if (!mapa.has(k)) mapa.set(k, []); mapa.get(k).push(t); }
  const esc_ = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let rx;
  try { rx = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + terms.map((t) => t.e.split(" ").map(esc_).join("\\s+")).join("|") + ")(?![\\p{L}\\p{N}_])", "giu"); }
  catch { return []; }
  const out = []; let m;
  while ((m = rx.exec(texto))) {
    const plano = m[0].replace(/\s+/g, " ");
    const t = (mapa.get(plano.toLowerCase()) || []).find((x) => x.i || x.e === plano);
    if (t) out.push({ i: m.index, j: m.index + m[0].length, e: t.e, d: t.d });
    if (!m[0].length) rx.lastIndex++;
  }
  return out;
}
/* Capa detrás del cuadro de texto que pinta las mismas letras y resalta las palabras del
   diccionario (azul) y las horas con zona {hora 21:00 America/Chicago} (verde, con lo que dirán hoy) */
const HZ_RX = /\{hora(_evento)?\s+[^{}|]+?\s*(?:\|\s*(?:palabras|24h|12h)\s*)?\}/g;
function pronResaltar(ta, lista, resumen) {
  const caja = document.createElement("div"); caja.className = "pron-caja";
  const capa = document.createElement("div"); capa.className = "pron-capa"; capa.setAttribute("aria-hidden", "true");
  ta.parentNode.insertBefore(caja, ta); caja.appendChild(capa); caja.appendChild(ta);
  const cs = getComputedStyle(ta);
  for (const p of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderRadius", "boxSizing", "textIndent", "tabSize"]) capa.style[p] = cs[p];
  capa.style.backgroundColor = cs.backgroundColor;
  ta.classList.add("pron-ta");
  let horasHtml = "", dicHtml = "", tHz = null, ultimo = null;
  const muestra = () => {
    if (!resumen) return;
    resumen.innerHTML = [horasHtml, dicHtml].filter(Boolean).join("<br>");
    resumen.classList.toggle("hidden", !horasHtml && !dicHtml);
  };
  const horas = (t) => {
    const toks = t.match(HZ_RX) || [];
    const clave = toks.join("\n");
    if (clave === ultimo) return;
    ultimo = clave; clearTimeout(tHz);
    if (!toks.length) { horasHtml = ""; return muestra(); }
    tHz = setTimeout(async () => {
      try {
        const r = await api("api/horas/probar", { method: "POST", json: { texto: toks.join(" ") } });
        horasHtml = `🕗 ${LG("Hoy dirá", "Today it says")}: ` + r.items.map((x) => x.ok
          ? `<span class="pron-par" translate="no"><mark class="hz">${esc(x.detalle)}</mark> → «${esc(x.dice)}»</span>`
          : `<span class="pron-par hz-mal" translate="no">⚠ <code>${esc(x.token)}</code>: ${esc(x.error)}</span>`).join(" ");
      } catch (e) { horasHtml = "⚠ " + esc(e.message); }
      muestra();
    }, 350);
  };
  const pinta = () => {
    const t = ta.value, marcas = [];
    let m; HZ_RX.lastIndex = 0;
    while ((m = HZ_RX.exec(t))) marcas.push({ i: m.index, j: m.index + m[0].length, hz: true });
    // Las palabras del diccionario dentro de un token de hora no cuentan (la hora se calcula antes)
    const dentro = (x) => marcas.some((h) => x.i < h.j && x.j > h.i);
    const dic = pronMarcas(t, lista).filter((x) => !dentro(x));
    const todas = marcas.concat(dic).sort((a, b) => a.i - b.i);
    let h = "", k = 0;
    for (const x of todas) { h += esc(t.slice(k, x.i)) + `<mark${x.hz ? ' class="hz"' : ""}>${esc(t.slice(x.i, x.j))}</mark>`; k = x.j; }
    capa.innerHTML = h + esc(t.slice(k)) + "\n";
    capa.scrollTop = ta.scrollTop;
    const vistos = new Map(); dic.forEach((x) => vistos.set(x.e, x.d));
    dicHtml = vistos.size ? `📖 ${LG("Del diccionario", "From the dictionary")}: ` + [...vistos].map(([e, d]) => `<span class="pron-par" translate="no"><mark>${esc(e)}</mark> → «${esc(d)}»</span>`).join(" ") : "";
    muestra(); horas(t);
  };
  ta.addEventListener("input", pinta);
  ta.addEventListener("scroll", () => { capa.scrollTop = ta.scrollTop; });
  if (window.ResizeObserver) new ResizeObserver(() => { capa.style.height = ta.offsetHeight + "px"; }).observe(ta);
  pinta();
  return pinta;
}

/* Botones «🕗 Hora de otra zona» y «📅 Hora de un evento»: arman el token y lo insertan en el texto */
async function horaPanel(box, ta, despues, eventos) {
  if (!box) return;
  box.innerHTML = `<div class="row gap wrap hz-btns">
      <button type="button" class="btn sm" data-hzabre="zona">🕗 ${LG("Hora de otra zona", "Time in another zone")}</button>
      ${eventos ? `<button type="button" class="btn sm" data-hzabre="evento">📅 ${LG("Hora de un evento", "Time of an event")}</button>` : ""}
    </div>
    <div class="hz-panel hidden" data-hzp="zona">
      <div class="row gap wrap"><label>${LG("Hora allá", "Time there")}<input type="time" data-hz="h" value="21:00"></label>
        <label class="hz-zona">${LG("Zona", "Zone")}<select data-hz="z"><option>…</option></select></label></div>
      ${hzFormatos("z")}
      <p class="muted hz-prev" data-hzprev="zona"></p>
      <div class="row gap"><button type="button" class="btn sm primary" data-hzins="zona">${LG("Insertar", "Insert")}</button><button type="button" class="btn sm ghost" data-hzcerrar>${LG("Cerrar", "Close")}</button></div>
    </div>
    ${eventos ? `<div class="hz-panel hidden" data-hzp="evento">
      <label>${LG("Evento", "Event")}<select data-hz="ev"><option>…</option></select></label>
      ${hzFormatos("e")}
      <p class="muted hz-prev" data-hzprev="evento"></p>
      <div class="row gap"><button type="button" class="btn sm primary" data-hzins="evento">${LG("Insertar", "Insert")}</button><button type="button" class="btn sm ghost" data-hzcerrar>${LG("Cerrar", "Close")}</button></div>
    </div>` : ""}`;
  const q = (s) => box.querySelector(s);
  const token = (tipo) => {
    const fmt = (box.querySelector(`[name=hzf_${tipo === "zona" ? "z" : "e"}]:checked`) || {}).value || "palabras";
    if (tipo === "zona") return `{hora ${q("[data-hz=h]").value || "21:00"} ${q("[data-hz=z]").value}${fmt === "palabras" ? "" : " | " + fmt}}`;
    const ev = q("[data-hz=ev]").value;
    return ev ? `{hora_evento ${ev}${fmt === "palabras" ? "" : " | " + fmt}}` : "";
  };
  let tPrev = null;
  const prev = (tipo) => {
    clearTimeout(tPrev);
    tPrev = setTimeout(async () => {
      const t = token(tipo), out = q(`[data-hzprev=${tipo}]`); if (!out) return;
      if (!t) { out.textContent = ""; return; }
      try {
        const r = await api("api/horas/probar", { method: "POST", json: { texto: t } }), x = r.items[0];
        out.innerHTML = x && x.ok ? `${LG("Hoy aquí", "Today here")}: <b>${esc(anFecha(x.aqui))}</b> → ${LG("dirá", "it says")} «<b>${esc(x.dice)}</b>»`
          : "⚠ " + esc(x ? x.error : "");
      } catch (e) { out.textContent = "⚠ " + e.message; }
    }, 250);
  };
  box.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.hzabre) {
      const tipo = b.dataset.hzabre;
      box.querySelectorAll("[data-hzp]").forEach((p) => p.classList.toggle("hidden", p.dataset.hzp !== tipo || !p.classList.contains("hidden")));
      if (tipo === "zona" && !S.hzZonas) {
        try { S.hzZonas = await api("api/zonas"); } catch { S.hzZonas = { zonas: [] }; }
      }
      if (tipo === "zona") {
        const sel = q("[data-hz=z]"), zs = S.hzZonas.zonas.filter((z) => z.id);
        if (sel.options.length < 2) sel.innerHTML = zs.map((z) => `<option value="${esc(z.id)}" ${z.id === "America/Chicago" ? "selected" : ""}>${esc(z.nombre)}</option>`).join("");
      }
      if (tipo === "evento") {
        const sel = q("[data-hz=ev]");
        if (sel.options.length < 2) {
          let evs = (S.an && S.an.eventos) || null;
          if (!evs) { try { evs = (await api("api/eventos")).eventos; } catch { evs = []; } }
          sel.innerHTML = `<option value="">— ${LG("Elige el evento", "Choose the event")} —</option>` + evs.map((x) => `<option value="${esc(x.nombre)}">${esc(x.nombre)}</option>`).join("");
        }
      }
      return prev(tipo);
    }
    if (b.dataset.hzcerrar !== undefined) { box.querySelectorAll("[data-hzp]").forEach((p) => p.classList.add("hidden")); return; }
    if (b.dataset.hzins) {
      const t = token(b.dataset.hzins); if (!t) return toast(LG("Elige el evento", "Choose the event"), true);
      const p = ta.selectionStart ?? ta.value.length;
      ta.value = ta.value.slice(0, p) + t + ta.value.slice(ta.selectionEnd ?? p);
      ta.focus(); ta.selectionStart = ta.selectionEnd = p + t.length;
      box.querySelectorAll("[data-hzp]").forEach((x) => x.classList.add("hidden"));
      if (despues) despues();
    }
  };
  box.addEventListener("input", (e) => { const p = e.target.closest("[data-hzp]"); if (p) prev(p.dataset.hzp); });
  box.addEventListener("change", (e) => { const p = e.target.closest("[data-hzp]"); if (p) prev(p.dataset.hzp); });
}
function hzFormatos(k) {
  return `<div class="hz-fmt"><span class="muted">${LG("Decir", "Say")}:</span>
    <label class="check"><input type="radio" name="hzf_${k}" value="palabras" checked> ${LG("9 de la noche", "9 de la noche (words)")}</label>
    <label class="check"><input type="radio" name="hzf_${k}" value="24h"> 21:00</label>
    <label class="check"><input type="radio" name="hzf_${k}" value="12h"> 9 pm</label></div>`;
}

/* ── Programación → Anuncios → Pausas (pausas.py) ────────────────────────────
   Horarios en que el nodo se queda callado: anuncios programados, alertas / avisos y, si se pide, los tonos de
   cortesía (rpt.conf + reinicio de Asterisk, que hace el programa con el canal libre). */
const PZ_DIAS = () => [LG("Lu", "Mo"), LG("Ma", "Tu"), LG("Mi", "We"), LG("Ju", "Th"), LG("Vi", "Fr"), LG("Sá", "Sa"), LG("Do", "Su")];
const pzQue = (k, larga) => {
  const aslscan = S.pz && S.pz.categorias.includes("sismos");
  return {
    anuncios: larga ? LG("Anuncios programados (enviar uno a mano sí sale)", "Scheduled announcements (sending one by hand still works)") : LG("anuncios", "announcements"),
    alertas: aslscan ? (larga ? LG("Alertas de clima y pronóstico", "Weather and forecast alerts") : LG("clima", "weather"))
      : (larga ? LG("Avisos de la fuente de avisos (salen al terminar la pausa, si no han vencido)", "Alerts from the alerts feed (they go out after the pause, if not expired)") : LG("avisos", "alerts")),
    sismos: larga ? LG("Alertas de sismos", "Earthquake alerts") : LG("sismos", "earthquakes"),
    tonos: larga ? LG("Tonos de cortesía (todos, también el de los enlaces)", "Courtesy tones (all of them, link tone included)") : LG("tonos", "tones"),
  }[k] || k;
};
const pzCuando = (p) => {
  const dias = p.modo === "fecha" ? anFecha(p.fecha) : anDiasTxt(p.dias);
  return `${dias} · ${p.desde}–${p.hasta}${p.hasta < p.desde ? LG(" (del día siguiente)", " (next day)") : ""}${p.zona ? ` · ${LG("hora de", "time in")} <span translate="no">${esc(p.zona.split("/").pop().replace(/_/g, " "))}</span>` : ""}`;
};
let pzUlt = 0;
async function pzCargar(forzar) {
  if (!$("#pzBox")) return;
  if (!forzar && Date.now() - pzUlt < 5000) return pzRender();
  pzUlt = Date.now();
  try { S.pz = await api("api/pausas"); } catch (e) { $("#pzBox").innerHTML = ""; return; }
  pzRender();
}
function pzRender() {
  const d = S.pz, box = $("#pzBox");
  if (!d || !box) return;
  const adm = isAdmin(), cor = d.pausas.filter((p) => p.corriendo), t = d.tonos;
  let h = "";
  if (cor.length) {
    const que = [...new Set(cor.flatMap((p) => d.categorias.filter((k) => p[k])))].map((k) => pzQue(k)).join(", ");
    const fin = cor.map((p) => p.fin).sort().pop();
    h += `<div class="note pz-activa"><div><b>⏸ ${LG("En pausa", "Paused")}: ${cor.map((p) => `«<span translate="no">${esc(p.nombre)}</span>»`).join(", ")}</b> · ${LG("hasta", "until")} ${fin.slice(0, 10) === new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) ? LG("las ", "") + fin.slice(11) : anFecha(fin)}
      <small class="muted">${LG("Callando", "Silencing")}: ${esc(que)}</small></div>
      ${adm ? `<button type="button" class="btn sm" id="pzTerminar">▶ ${LG("Terminar ahora", "End now")}</button>` : ""}</div>`;
  }
  if (t && (t.pausa || t.espera)) {
    const tonosCor = cor.some((p) => p.tonos);
    const txt = t.espera ? esc(t.espera) : t.ya_estaban ? LG("Los tonos ya estaban silenciados; al terminar se quedan así.", "The tones were already silenced; they'll stay that way when it ends.")
      : LG("Tonos de cortesía silenciados por la pausa", "Courtesy tones silenced by the pause") + (t.nombre ? ` «<span translate="no">${esc(t.nombre)}</span>»` : "");
    h += `<div class="note ${t.espera ? "warn" : ""} pz-activa"><div>🔇 ${txt}</div>
      ${adm && t.pausa && !tonosCor && t.espera ? `<button type="button" class="btn sm" id="pzTonosYa" title="${LG("Reinicia Asterisk aunque haya enlaces conectados (se cortan)", "Restarts Asterisk even with links connected (they drop)")}">🔔 ${LG("Regresar ahora", "Bring back now")}</button>` : ""}</div>`;
  }
  const filas = d.pausas.map((p) => `<div class="pz-fila ${p.activo === false ? "pz-off" : ""}">
      <div class="pz-info"><b translate="no">${esc(p.nombre)}</b>${p.corriendo ? ` <span class="chip warn">⏸ ${LG("ahora", "now")}</span>` : p.terminada ? ` <span class="chip">${LG("terminada antes", "ended early")}</span>` : ""}
        <small class="muted">${pzCuando(p)}</small>
        <small>${d.categorias.filter((k) => p[k]).map((k) => `<span class="chip">${esc(pzQue(k))}</span>`).join(" ")}
        ${p.activo === false ? `<span class="muted">${LG("apagada", "off")}</span>` : p.proxima && !p.corriendo ? `<span class="muted">${LG("próxima", "next")}: ${anFecha(p.proxima)}</span>` : ""}</small></div>
      ${adm ? `<div class="row gap pz-acc"><label class="pz-sw" title="${LG("Encendida / apagada", "On / off")}"><input type="checkbox" data-pzon="${p.id}" ${p.activo === false ? "" : "checked"}> ${LG("Activa", "On")}</label>
        <button type="button" class="btn sm" data-pzedit="${p.id}">✎</button><button type="button" class="btn sm danger-soft" data-pzdel="${p.id}" title="${LG("Borrar", "Delete")}">🗑</button></div>` : ""}</div>`).join("");
  const abierto = S.pzAbierto != null ? S.pzAbierto : cor.length > 0;
  h += `<details class="pz-wrap" ${abierto ? "open" : ""}><summary>⏸ ${LG("Pausas", "Pauses")} ${d.pausas.length ? `(${d.pausas.length})` : ""} <small class="muted">· ${LG("horarios en que el nodo se queda callado (boletines, redes)", "times when the node stays quiet (bulletins, nets)")}</small></summary>
    ${filas || `<p class="muted">${LG("No hay pausas.", "No pauses.")}</p>`}
    ${adm ? `<button type="button" class="btn sm" id="pzNueva">＋ ${LG("Nueva pausa", "New pause")}</button>` : ""}</details>`;
  box.innerHTML = h;
  const det = box.querySelector("details");
  det.addEventListener("toggle", () => { S.pzAbierto = det.open; });
}
document.addEventListener("click", async (e) => {
  const x = e.target.closest && e.target.closest("#pzNueva, [data-pzedit], [data-pzdel], #pzTerminar, #pzTonosYa");
  if (!x) return;
  if (x.id === "pzNueva") return pzForm(null);
  if (x.dataset.pzedit) return pzForm(S.pz.pausas.find((p) => p.id === +x.dataset.pzedit));
  try {
    if (x.dataset.pzdel) {
      const p = S.pz.pausas.find((q) => q.id === +x.dataset.pzdel);
      if (!(await confirmBox(LG(`¿Borrar la pausa «${p.nombre}»?`, `Delete the pause «${p.nombre}»?`), LG("Borrar", "Delete")))) return;
      S.pz = await api(`api/pausas/${p.id}`, { method: "DELETE" });
    } else if (x.id === "pzTerminar") {
      const tonos = S.pz.pausas.some((p) => p.corriendo && p.tonos);
      if (!(await confirmBox(LG("¿Terminar la pausa ahora? Vuelve a valer la siguiente vez que toque.", "End the pause now? It applies again next time.")
        + (tonos ? " " + LG("Los tonos se regresan con el canal libre y sin enlaces nuevos conectados (reinicia Asterisk).", "Tones come back when the channel is free and no new links are connected (restarts Asterisk).") : ""), LG("Terminar", "End"), false))) return;
      S.pz = await api("api/pausas/terminar", { method: "POST" });
    } else if (x.id === "pzTonosYa") {
      if (!(await confirmBox(LG("¿Regresar los tonos ya? Reinicia Asterisk aunque haya enlaces conectados: se cortan y los fijos vuelven solos.", "Bring the tones back now? Restarts Asterisk even with links connected: they drop and permanent ones reconnect."), LG("Regresar", "Bring back")))) return;
      S.pz = await api("api/pausas/tonos", { method: "POST" });
    }
  } catch (err) { return toast(err.message, true); }
  pzUlt = Date.now(); pzRender();
});
document.addEventListener("change", async (e) => {
  const c = e.target.closest && e.target.closest("[data-pzon]");
  if (!c) return;
  try { S.pz = await api(`api/pausas/${c.dataset.pzon}/activo`, { method: "POST", json: { on: c.checked } }); } catch (err) { toast(err.message, true); }
  pzUlt = Date.now(); pzRender();
});
function pzForm(p) {
  const d = S.pz, n = !p;
  p = p || { nombre: "", modo: "dias", dias: "6", fecha: "", desde: "08:50", hasta: "11:00", zona: "", activo: true, anuncios: true, alertas: true, sismos: false, tonos: false };
  const zonas = d.zonas.some((z) => z.id === p.zona) ? d.zonas : d.zonas.concat([{ id: p.zona, nombre: p.zona }]);
  openModal(n ? LG("Nueva pausa", "New pause") : LG("Editar pausa", "Edit pause"), `<form id="pzF" class="pz-form" autocomplete="off">
    <label>${LG("Nombre", "Name")}<input name="nombre" maxlength="60" required value="${esc(p.nombre)}" placeholder="${LG("Boletín FMRE", "Sunday bulletin")}"></label>
    <div class="row gap wrap"><label class="pz-r"><input type="radio" name="modo" value="dias" ${p.modo !== "fecha" ? "checked" : ""}> ${LG("Cada semana", "Every week")}</label>
      <label class="pz-r"><input type="radio" name="modo" value="fecha" ${p.modo === "fecha" ? "checked" : ""}> ${LG("Un día", "One day")}</label></div>
    <div class="pz-dias" id="pzDias">${PZ_DIAS().map((t, i) => `<label class="pz-dia"><input type="checkbox" value="${i}" ${p.dias.includes(String(i)) ? "checked" : ""}> ${t}</label>`).join("")}</div>
    <label id="pzFecha">${LG("Fecha", "Date")}<input type="date" name="fecha" value="${esc(p.fecha)}"></label>
    <div class="row gap wrap"><label>${LG("Desde", "From")}<input type="time" name="desde" required value="${esc(p.desde)}"></label>
      <label>${LG("Hasta", "To")}<input type="time" name="hasta" required value="${esc(p.hasta)}"></label></div>
    <small class="muted">${LG("Si «hasta» es antes que «desde», termina al día siguiente (por ejemplo, de 23:00 a 01:00).", "If «to» is before «from», it ends the next day (e.g. 23:00 to 01:00).")}</small>
    <label>${LG("En la hora de", "In the time of")}<select name="zona">${zonas.map((z) => `<option value="${esc(z.id)}" ${z.id === p.zona ? "selected" : ""}>${esc(z.nombre)}</option>`).join("")}</select></label>
    <small class="muted">${LG("Para un boletín de otra ciudad: la pausa se recorre sola cuando allá cambian al horario de verano.", "For a bulletin from another city: the pause shifts by itself when they change to daylight saving time.")}</small>
    <fieldset class="pz-que"><legend>${LG("Qué se calla", "What goes quiet")}</legend>
      ${d.categorias.map((k) => `<label><input type="checkbox" name="${k}" ${p[k] ? "checked" : ""} ${k === "tonos" && !d.tonos_disponible && !p.tonos ? "disabled" : ""}> ${esc(pzQue(k, true))}</label>`).join("")}
      ${d.tonos_disponible ? `<small class="muted pz-nota">🔇 ${LG("Tonos: al empezar hace «Silenciar todos» y al terminar «Regresar los tonos» (Ajustes → Tonos). Cada cambio reinicia Asterisk con el canal libre, y eso corta los enlaces: al empezar no importa (todavía no te conectas al boletín); al terminar espera a que se desconecte el enlace que se conectó durante la pausa.", "Tones: at the start it does «Silence all» and at the end «Bring tones back» (Settings → Tones). Each change restarts Asterisk with the channel free, which drops links: at the start it doesn't matter; at the end it waits until the link connected during the pause disconnects.")}</small>`
        : `<small class="muted pz-nota">${LG("Los tonos solo se pueden callar en nodos AllStar donde esta página puede reiniciar Asterisk.", "Tones can only be silenced on AllStar nodes where this page can restart Asterisk.")}</small>`}</fieldset>
    <label class="pz-r"><input type="checkbox" name="activo" ${p.activo === false ? "" : "checked"}> ${LG("Activa", "On")}</label>
    <div class="modal-actions"><button type="button" class="btn" id="pzCancel">${LG("Cancelar", "Cancel")}</button><button class="btn primary" type="submit">${LG("Guardar", "Save")}</button></div></form>`);
  const f = $("#pzF");
  const modo = () => { const fe = f.modo.value === "fecha"; $("#pzDias").classList.toggle("hidden", fe); $("#pzFecha").classList.toggle("hidden", !fe); };
  f.querySelectorAll("[name=modo]").forEach((r) => (r.onchange = modo)); modo();
  $("#pzCancel").onclick = closeModal;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const b = { nombre: f.nombre.value, modo: f.modo.value, fecha: f.fecha.value, desde: f.desde.value, hasta: f.hasta.value, zona: f.zona.value, activo: f.activo.checked,
      dias: [...f.querySelectorAll("#pzDias input:checked")].map((c) => c.value).join("") };
    d.categorias.forEach((k) => (b[k] = f[k].checked));
    try { S.pz = await api(n ? "api/pausas" : `api/pausas/${p.id}`, { method: n ? "POST" : "PUT", json: b }); }
    catch (err) { return toast(err.message, true); }
    closeModal(); toast(LG("Pausa guardada", "Pause saved")); S.pzAbierto = true; pzUlt = Date.now(); pzRender();
  };
}
