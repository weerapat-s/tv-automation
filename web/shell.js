"use strict";
/* ============================================================
   TV Automation — shared shell: OBS connection, sidebar (clock,
   live indicator, scene-cut buttons, LIVE NOW, SYSTEM LOGS),
   scene-mapping settings. Loaded on every page.
   Exposes window.TVA = { obs, state, el, log, toast, onReady }
   for page-specific scripts (app-news.js, app-graphics.js, …).
   ============================================================ */

const OBSWebSocketCtor = window.OBSWebSocket && (window.OBSWebSocket.default || window.OBSWebSocket);
if (typeof OBSWebSocketCtor !== "function") alert("Failed to load obs-websocket-js. Check obs-ws.js is present.");
const obs = new OBSWebSocketCtor();

const STORAGE_KEY = "tvauto.conn";
const SCENEMAP_KEY = "tvauto.scenemap";
const EVENT_SUBS = 2047; // standard events

const state = {
  connected: false,
  currentScene: null,
  streaming: false,
  sceneSince: null,
  userDisconnected: false,
  sceneList: [],
  sceneMap: loadSceneMap(), // { news, camera, ad } -> real OBS scene names
};

const $ = (id) => document.getElementById(id);
const el = {
  setup: $("setup"), host: $("host"), port: $("port"), password: $("password"),
  remember: $("remember"), connectBtn: $("connectBtn"), setupStatus: $("setupStatus"),
  app: $("app"), saveBtn: $("saveBtn"),
  clock: $("clock"),
  liveIndicator: $("liveIndicator"), liveLabel: $("liveLabel"),
  btnNews: $("btnNews"), btnCamera: $("btnCamera"), btnAd: $("btnAd"),
  liveNowLine: $("liveNowLine"), liveNowFill: $("liveNowFill"), liveNowTime: $("liveNowTime"),
  logs: $("logs"), toast: $("toast"), reconnPill: $("reconnPill"),
  streamBtn: $("streamBtn"), streamLabel: $("streamLabel"),
  recordBtn: $("recordBtn"), recordLabel: $("recordLabel"),
  transitionSelect: $("transitionSelect"), transitionMs: $("transitionMs"),
  studioBtn: $("studioBtn"), studioBox: $("studioBox"),
  previewScene: $("previewScene"), takeBtn: $("takeBtn"), vcamBtn: $("vcamBtn"),
  btnSceneSetup: $("btnSceneSetup"), sceneSetupModal: $("sceneSetupModal"),
  mapNews: $("mapNews"), mapCamera: $("mapCamera"), mapAd: $("mapAd"),
  saveSceneMap: $("saveSceneMap"), closeSceneSetup: $("closeSceneSetup"),
};

/* ---------------- simple navigation + first-run help ----------------
   The control panel has grown to ten pages. Keep the original tab bar for
   experienced operators, but also provide one task-oriented menu that works
   the same way on every page (and does not require horizontal swiping on an
   iPad). */
const NAV_GROUPS = [
  {
    title: "ควบคุมรายการ",
    items: [
      ["index.html", "📅", "ผังรายการ", "เรียงคิวและตัดเข้าฉากตามลำดับ"],
      ["news.html", "📰", "เล่าข่าว", "เลือกภาพหรือวิดีโอขึ้นจอ"],
      ["ads.html", "📢", "โฆษณา", "ควบคุมช่วงพักโฆษณา"],
    ],
  },
  {
    title: "ภาพและเสียง",
    items: [
      ["graphics.html", "🎨", "กราฟิก", "ชื่อผู้พูด ข่าววิ่ง และนับถอยหลัง"],
      ["labels.html", "🏷", "ป้าย & อิโมจิ", "ป้ายข้อความ Kiss Cam และอิโมจิ"],
      ["sound.html", "🔊", "เสียง", "เปิดเสียงเอฟเฟกต์แบบปุ่มเดียว"],
    ],
  },
  {
    title: "กีฬา",
    items: [
      ["sports.html", "🏆", "สกอร์บอร์ด", "คะแนน เวลา และการ์ดก่อนแข่ง"],
      ["var.html", "🎞", "VAR", "เลือกช่วงและเล่นภาพย้อนหลัง"],
      ["tournament.html", "🥇", "ทัวร์นาเมนต์", "ตารางแข่ง สายแข่งขัน และผู้ชนะ"],
    ],
  },
  {
    title: "เครื่องมือเพิ่มเติม",
    items: [
      ["custom.html", "🧩", "กราฟิก HTML", "เพิ่มและเปิดกราฟิกที่สร้างเอง"],
    ],
  },
];

let appMenuOverlay = null;
let appMenuButton = null;

function currentPageFile() {
  return location.pathname.split("/").pop() || "index.html";
}

function enhanceSetup() {
  const card = el.setup && el.setup.querySelector(".setup-card");
  if (!card || card.dataset.simpleSetup) return;
  card.dataset.simpleSetup = "true";

  const heading = card.querySelector("h1");
  const subtitle = card.querySelector(".subtitle");
  const hostLabel = card.querySelector('label[for="host"]');
  const portLabel = card.querySelector('label[for="port"]');
  const passwordLabel = card.querySelector('label[for="password"]');
  const rememberLabel = el.remember && el.remember.closest("label");

  if (heading) heading.textContent = "เชื่อมต่อ OBS";
  if (subtitle) subtitle.textContent = "เปิด OBS ไว้ แล้วใส่รหัสผ่านเพียงครั้งเดียว";
  if (passwordLabel) passwordLabel.textContent = "รหัสผ่าน OBS WebSocket";
  if (rememberLabel) {
    const text = rememberLabel.querySelector("span");
    if (text) text.textContent = "จำข้อมูลไว้ในเครื่องนี้";
  }
  el.password.placeholder = "เว้นว่างได้ ถ้า OBS ไม่ได้ตั้งรหัสผ่าน";
  el.connectBtn.textContent = "เชื่อมต่อ OBS";

  const passwordRow = document.createElement("div");
  passwordRow.className = "password-row";
  el.password.parentNode.insertBefore(passwordRow, el.password);
  passwordRow.appendChild(el.password);
  const showPassword = document.createElement("button");
  showPassword.type = "button";
  showPassword.className = "btn-show-password";
  showPassword.textContent = "แสดง";
  showPassword.setAttribute("aria-label", "แสดงรหัสผ่าน");
  showPassword.addEventListener("click", () => {
    const showing = el.password.type === "text";
    el.password.type = showing ? "password" : "text";
    showPassword.textContent = showing ? "แสดง" : "ซ่อน";
    showPassword.setAttribute("aria-label", showing ? "แสดงรหัสผ่าน" : "ซ่อนรหัสผ่าน");
  });
  passwordRow.appendChild(showPassword);

  const hint = document.createElement("p");
  hint.className = "setup-hint";
  hint.textContent = `ระบบเลือกเครื่อง ${location.hostname || "localhost"} และพอร์ต 4455 ให้อัตโนมัติ`;
  passwordRow.insertAdjacentElement("afterend", hint);

  const advanced = document.createElement("details");
  advanced.className = "setup-advanced";
  const summary = document.createElement("summary");
  summary.textContent = "ตั้งค่าที่อยู่ OBS (กรณีเชื่อมต่อคนละเครื่อง)";
  advanced.appendChild(summary);
  if (hostLabel) { hostLabel.textContent = "ที่อยู่เครื่อง OBS"; advanced.appendChild(hostLabel); }
  advanced.appendChild(el.host);
  if (portLabel) { portLabel.textContent = "พอร์ต"; advanced.appendChild(portLabel); }
  advanced.appendChild(el.port);
  card.insertBefore(advanced, rememberLabel || el.connectBtn);
}

function setAppMenu(open) {
  if (!appMenuOverlay || !appMenuButton) return;
  appMenuOverlay.classList.toggle("hidden", !open);
  document.body.classList.toggle("menu-open", open);
  appMenuButton.setAttribute("aria-expanded", String(open));
  if (open) appMenuOverlay.querySelector(".menu-close").focus();
  else appMenuButton.focus();
}

function buildAppMenu() {
  const topbar = document.getElementById("topbar");
  const tabs = topbar && topbar.querySelector(".tabs");
  const brand = topbar && topbar.querySelector(".brand");
  if (!topbar || !tabs || !brand || document.getElementById("appMenu")) return;

  const currentFile = currentPageFile();
  const allItems = NAV_GROUPS.flatMap((group) => group.items);
  const currentItem = allItems.find((item) => item[0] === currentFile) || allItems[0];

  appMenuButton = document.createElement("button");
  appMenuButton.id = "appMenuBtn";
  appMenuButton.className = "menu-trigger";
  appMenuButton.type = "button";
  appMenuButton.setAttribute("aria-controls", "appMenu");
  appMenuButton.setAttribute("aria-expanded", "false");
  appMenuButton.setAttribute("aria-label", "เปิดเมนูทั้งหมด");
  appMenuButton.innerHTML = '<span aria-hidden="true">☰</span><span>เมนู</span>';
  topbar.insertBefore(appMenuButton, tabs);

  const currentPage = document.createElement("div");
  currentPage.className = "current-page-label";
  currentPage.innerHTML = `<span aria-hidden="true">${currentItem[1]}</span><span>${currentItem[2]}</span>`;
  topbar.insertBefore(currentPage, tabs);

  appMenuOverlay = document.createElement("div");
  appMenuOverlay.id = "appMenu";
  appMenuOverlay.className = "app-menu-overlay hidden";
  appMenuOverlay.innerHTML = `
    <section class="app-menu-panel" role="dialog" aria-modal="true" aria-labelledby="appMenuTitle">
      <div class="app-menu-head">
        <div>
          <h2 id="appMenuTitle">เลือกสิ่งที่ต้องการทำ</h2>
          <p>ทุกเมนูของ TV Automation อยู่ที่นี่</p>
        </div>
        <button class="menu-close" type="button" aria-label="ปิดเมนู">✕</button>
      </div>
      <div class="quick-cut-card">
        <div>
          <strong>ตัดฉากด่วน</strong>
          <span>ใช้ได้จากทุกหน้า</span>
        </div>
        <div class="quick-cut-grid">
          <button type="button" data-scene-slot="news">📋 เล่าข่าว</button>
          <button type="button" data-scene-slot="camera">📹 กล้องสด</button>
          <button type="button" data-scene-slot="ad">🎬 โฆษณา</button>
        </div>
      </div>
      <div class="menu-groups"></div>
      <p class="menu-shortcut">เคล็ดลับ: กด <kbd>Ctrl</kbd> + <kbd>K</kbd> เพื่อเปิดเมนูนี้</p>
    </section>`;

  const groups = appMenuOverlay.querySelector(".menu-groups");
  NAV_GROUPS.forEach((group) => {
    const section = document.createElement("section");
    section.className = "menu-group";
    const title = document.createElement("h3");
    title.textContent = group.title;
    section.appendChild(title);
    const links = document.createElement("div");
    links.className = "menu-links";
    group.items.forEach(([href, icon, label, description]) => {
      const link = document.createElement("a");
      link.className = "menu-item" + (href === currentFile ? " active" : "");
      link.href = href;
      if (href === currentFile) link.setAttribute("aria-current", "page");
      link.innerHTML = `<span class="menu-item-icon" aria-hidden="true">${icon}</span><span><strong>${label}</strong><small>${description}</small></span>`;
      links.appendChild(link);
    });
    section.appendChild(links);
    groups.appendChild(section);
  });
  document.body.appendChild(appMenuOverlay);

  appMenuButton.addEventListener("click", () => setAppMenu(appMenuOverlay.classList.contains("hidden")));
  appMenuOverlay.querySelector(".menu-close").addEventListener("click", () => setAppMenu(false));
  appMenuOverlay.addEventListener("click", (event) => {
    if (event.target === appMenuOverlay) setAppMenu(false);
  });
  appMenuOverlay.querySelectorAll("[data-scene-slot]").forEach((button) => {
    button.addEventListener("click", () => {
      const slot = button.dataset.sceneSlot;
      setAppMenu(false);
      cutTo(slot, `ตัดเข้าฉาก${SLOT_LABEL[slot]}`);
    });
  });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      setAppMenu(appMenuOverlay.classList.contains("hidden"));
    } else if (event.key === "Escape" && !appMenuOverlay.classList.contains("hidden")) {
      setAppMenu(false);
    }
  });
}

function setConnectionUi(mode) {
  if (!el.saveBtn) return;
  const view = {
    connecting: ["connecting", "● กำลังเชื่อมต่อ OBS"],
    ready: ["ready", "● OBS พร้อม · บันทึกอัตโนมัติ"],
    reconnecting: ["reconnecting", "● OBS หลุด · กำลังเชื่อมต่อใหม่"],
    offline: ["offline", "● OBS ยังไม่เชื่อมต่อ"],
  }[mode] || ["offline", "● OBS ยังไม่เชื่อมต่อ"];
  el.saveBtn.className = `btn-save system-status ${view[0]}`;
  el.saveBtn.textContent = view[1];
  el.saveBtn.title = "ข้อมูลการตั้งค่าบันทึกอัตโนมัติ";
}

function enhanceTopbar() {
  buildAppMenu();
  setConnectionUi("connecting");
}

/* list of callbacks page scripts register to run once OBS is connected & bootstrapped */
const _readyCallbacks = [];
function onReady(fn) { state.connected ? fn() : _readyCallbacks.push(fn); }

/* ---------------- toast ---------------- */
let _toastTimer = null;
function toast(msg, isError = false) {
  el.toast.textContent = msg;
  el.toast.className = "toast" + (isError ? " error" : "");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
}

/* ---------------- system log ---------------- */
function log(msg) {
  const t = new Date().toLocaleTimeString("th-TH", { hour12: false });
  const line = document.createElement("div");
  line.textContent = `[${t}] ${msg}`;
  el.logs.insertBefore(line, el.logs.firstChild);
  while (el.logs.children.length > 200) el.logs.removeChild(el.logs.lastChild);
}

/* ---------------- clock ---------------- */
setInterval(() => {
  el.clock.textContent = new Date().toLocaleTimeString("th-TH", { hour12: false });
}, 1000);

/* ---------------- connection ---------------- */
function setSetupStatus(msg, kind = "info") {
  el.setupStatus.textContent = msg;
  el.setupStatus.className = "status-line " + kind;
}

function friendlyError(err) {
  const msg = String(err && (err.message || err)) || "Unknown error";
  const code = err && err.code;
  if (code === 4009 || /authentication/i.test(msg)) return "รหัสผ่านไม่ถูกต้อง กรุณาตรวจใน OBS > Settings > WebSocket Server Settings";
  if (/failed to connect|connection|ECONN|refused|closed before/i.test(msg))
    return "ติดต่อ OBS ไม่ได้ — ตรวจว่าเปิด OBS และเปิด WebSocket Server แล้ว";
  return "เชื่อมต่อไม่สำเร็จ: " + msg;
}

async function connect(silent) {
  const host = el.host.value.trim();
  const port = el.port.value.trim() || "4455";
  const password = el.password.value;
  if (!host) { if (!silent) setSetupStatus("กรุณาใส่ที่อยู่เครื่อง OBS", "error"); return; }

  const url = `ws://${host}:${port}`;
  el.connectBtn.disabled = true;
  el.connectBtn.textContent = "กำลังเชื่อมต่อ…";
  setConnectionUi("connecting");
  setSetupStatus(`กำลังติดต่อ OBS ที่ ${host}:${port} …`, "info");

  try {
    await obs.connect(url, password || undefined, { eventSubscriptions: EVENT_SUBS, rpcVersion: 1 });
    state.connected = true;
    state.userDisconnected = false;
    state.lastConn = { url, password: password || undefined };  // for silent reconnects
    reconnectAttempt = 0;
    showReconnecting(false);
    if (el.remember.checked) saveConn(host, port, password); else clearConn();
    setConnectionUi("ready");
    setSetupStatus("เชื่อมต่อแล้ว", "ok");
    el.setup.classList.add("hidden");
    el.app.classList.remove("hidden");
    log("Connected to OBS WebSocket");
    await bootstrap();
    _readyCallbacks.splice(0).forEach((fn) => fn());
  } catch (err) {
    state.connected = false;
    setConnectionUi("offline");
    setSetupStatus(friendlyError(err), "error");
  } finally {
    el.connectBtn.disabled = false;
    el.connectBtn.textContent = "เชื่อมต่อ OBS";
  }
}

/* ---------------- reconnect ----------------
   A dropped OBS connection used to leave every page dead until someone
   noticed and pressed Connect again — during a live show that is the worst
   possible failure. Reconnect on our own, backing off up to 10s, and say so
   on screen while it is happening. */
let reconnectAttempt = 0;
let reconnectTimer = null;

function showReconnecting(on) {
  if (!el.reconnPill) return;
  el.reconnPill.classList.toggle("hidden", !on);
}

function scheduleReconnect() {
  if (state.userDisconnected || !state.lastConn) return;
  clearTimeout(reconnectTimer);
  const delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttempt++));
  reconnectTimer = setTimeout(tryReconnect, delay);
}

async function tryReconnect() {
  if (state.connected || state.userDisconnected || !state.lastConn) return;
  setConnectionUi("reconnecting");
  try {
    await obs.connect(state.lastConn.url, state.lastConn.password, {
      eventSubscriptions: EVENT_SUBS, rpcVersion: 1,
    });
    state.connected = true;
    reconnectAttempt = 0;
    setConnectionUi("ready");
    showReconnecting(false);
    toast("เชื่อมต่อ OBS กลับมาแล้ว");
    log("Reconnected to OBS");
    await bootstrap();                       // re-read scenes/status after the gap
    _readyCallbacks.splice(0).forEach((fn) => fn());
  } catch (_) {
    scheduleReconnect();                     // still down — try again, slower
  }
}

async function bootstrap() {
  await loadSceneList();
  await Promise.all([loadScene(), loadStreamStatus(), loadRecordStatus()]);
  await loadTransitions();
  await refreshStudioMode();
  await refreshVirtualCam();
  await syncSceneMapWithServer();
  refreshButtonMapState();
}

async function loadSceneList() {
  const { scenes, currentProgramSceneName } = await obs.call("GetSceneList");
  state.sceneList = scenes.map((s) => s.sceneName).reverse();
  populateSceneSelects();
  return currentProgramSceneName;
}

async function loadScene() {
  const { currentProgramSceneName } = await obs.call("GetCurrentProgramScene");
  applyScene(currentProgramSceneName, false);
}

async function loadStreamStatus() {
  const { outputActive } = await obs.call("GetStreamStatus");
  applyStreamState(outputActive);
}

async function loadRecordStatus() {
  try {
    const { outputActive } = await obs.call("GetRecordStatus");
    applyRecordState(outputActive);
  } catch (_) {}
}

/* Bound once for the life of the page. Re-binding on every (re)connect would
   stack duplicate handlers, so a single scene change would be logged and
   applied several times over. */
function registerEvents() {
  obs.on("CurrentProgramSceneChanged", (data) => applyScene(data.sceneName, true));
  obs.on("StreamStateChanged", (data) => applyStreamState(data.outputActive));
  obs.on("RecordStateChanged", (data) => applyRecordState(data.outputActive));
  obs.on("StudioModeStateChanged", refreshStudioMode);
  obs.on("VirtualcamStateChanged", refreshVirtualCam);
  obs.on("CurrentPreviewSceneChanged", refreshPreviewScenes);
  obs.on("ConnectionClosed", () => {
    const wasConnected = state.connected;
    state.connected = false;
    setConnectionUi("reconnecting");
    if (state.userDisconnected) return;
    if (wasConnected) {
      toast("OBS หลุด — กำลังเชื่อมต่อใหม่…", true);
      log("OBS connection lost — reconnecting");
    }
    showReconnecting(true);
    scheduleReconnect();
  });
  obs.on("ConnectionError", () => {
    if (state.userDisconnected) return;
    showReconnecting(true);
    scheduleReconnect();
  });
}
registerEvents();

function saveConn(host, port, password) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ host, port, password })); } catch (_) {}
}
function clearConn() {
  try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
}
function loadConn() {
  /* Default the host to whatever address this page was opened on. On the PC
     that's "localhost"; on the iPad it's already the PC's LAN or Tailscale
     address — so a new device only has to enter the password. */
  if (location.hostname) el.host.value = location.hostname;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const { host, port, password } = JSON.parse(raw);
    if (host) el.host.value = host;
    if (port) el.port.value = port;
    if (password) el.password.value = password;
    return host || null;
  } catch (_) { return null; }
}

/* ---------------- scene / live state ---------------- */
const SLOT_LABEL = { news: "เล่าข่าว", camera: "กล้องสด", ad: "โฆษณา" };
const SLOT_BTN = { news: "btnNews", camera: "btnCamera", ad: "btnAd" };

function applyScene(sceneName, viaEvent) {
  state.currentScene = sceneName;
  state.sceneSince = Date.now();

  [el.btnNews, el.btnCamera, el.btnAd].forEach((b) => b.classList.remove("active-scene"));
  const slot = Object.keys(state.sceneMap).find((k) => state.sceneMap[k] === sceneName);
  if (slot) el[SLOT_BTN[slot]].classList.add("active-scene");

  const label = slot ? SLOT_LABEL[slot] : sceneName;
  el.liveNowLine.textContent = `${label}: ${state.streaming ? "กำลังออกอากาศ" : "Standby พร้อมออกอากาศ"}`;

  if (viaEvent) log(`Switched to scene: ${sceneName}`);
}

function applyStreamState(active) {
  state.streaming = active;
  applyStreamButton(active);
  el.liveIndicator.dataset.state = active ? "on" : "off";
  el.liveLabel.textContent = active ? "กำลังออกอากาศสด (Live Active)" : "ไม่ได้ออกอากาศ (Offline)";
  if (state.currentScene) applyScene(state.currentScene, false);
  log(active ? "Stream started" : "Stream stopped");
}

/* live-now elapsed timer */
setInterval(() => {
  if (!state.sceneSince) { el.liveNowTime.textContent = "--:-- / --:--"; el.liveNowFill.style.width = "0%"; return; }
  const secs = Math.floor((Date.now() - state.sceneSince) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  el.liveNowTime.textContent = `${mm}:${ss} elapsed`;
  el.liveNowFill.style.width = state.streaming ? "100%" : "0%";
}, 1000);

/* ---------------- stream / record ----------------
   These end or start a broadcast, so they are hold-to-activate rather than a
   plain tap — the same protection chosen for OBS Deck. A stray touch on a
   tablet must not be able to take the show off air. */
function onHold(button, handler, ms = 800) {
  if (!button) return;
  let timer = null;
  let fill = button.querySelector(".hold-fill");
  if (!fill) {
    fill = document.createElement("span");
    fill.className = "hold-fill";
    button.appendChild(fill);
  }

  const cancel = () => {
    clearTimeout(timer);
    timer = null;
    button.classList.remove("holding");
  };

  button.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    button.classList.add("holding");
    /* setTimeout, not requestAnimationFrame: rAF stops in a background tab,
       which would make a genuine hold silently never fire. */
    timer = setTimeout(() => { cancel(); handler(); }, ms);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((e) =>
    button.addEventListener(e, cancel));
}

async function toggleStream() {
  try {
    const { outputActive } = await obs.call("GetStreamStatus");
    await obs.call(outputActive ? "StopStream" : "StartStream");
    log(outputActive ? "Stream stopped by operator" : "Stream started by operator");
  } catch (err) {
    toast("สั่งสตรีมไม่สำเร็จ: " + (err.message || err), true);
  }
}

async function toggleRecord() {
  try {
    const { outputActive } = await obs.call("GetRecordStatus");
    await obs.call(outputActive ? "StopRecord" : "StartRecord");
    log(outputActive ? "Recording stopped by operator" : "Recording started by operator");
  } catch (err) {
    toast("สั่งอัดวิดีโอไม่สำเร็จ: " + (err.message || err), true);
  }
}

function applyRecordState(active) {
  state.recording = active;
  if (!el.recordBtn) return;
  el.recordBtn.dataset.state = active ? "on" : "off";
  el.recordLabel.textContent = active ? "⏺ กำลังอัด — กดค้างเพื่อหยุด" : "⏺ อัดวิดีโอ (กดค้าง)";
}

function applyStreamButton(active) {
  if (!el.streamBtn) return;
  el.streamBtn.dataset.state = active ? "on" : "off";
  el.streamLabel.textContent = active ? "⏹ หยุดออกอากาศ (กดค้าง)" : "🔴 เริ่มออกอากาศ (กดค้าง)";
}

onHold(el.streamBtn, toggleStream);
onHold(el.recordBtn, toggleRecord);

/* ---------------- studio mode ----------------
   Preview the next scene before it goes to air: pick it in the preview
   dropdown, then TAKE performs the transition. */
async function refreshStudioMode() {
  if (!el.studioBtn) return;
  try {
    const { studioModeEnabled } = await obs.call("GetStudioModeEnabled");
    state.studioMode = studioModeEnabled;
    el.studioBtn.dataset.state = studioModeEnabled ? "on" : "off";
    el.studioBtn.textContent = studioModeEnabled ? "🎬 Studio Mode: เปิด" : "🎬 Studio Mode: ปิด";
    if (el.studioBox) el.studioBox.classList.toggle("hidden", !studioModeEnabled);
    if (studioModeEnabled) await refreshPreviewScenes();
  } catch (_) {}
}

async function refreshPreviewScenes() {
  if (!el.previewScene) return;
  try {
    const { currentPreviewSceneName } = await obs.call("GetCurrentPreviewScene");
    el.previewScene.innerHTML = (state.sceneList || [])
      .map((n) => `<option value="${n}">${n}</option>`).join("");
    if (currentPreviewSceneName) el.previewScene.value = currentPreviewSceneName;
  } catch (_) {}
}

if (el.studioBtn) {
  el.studioBtn.addEventListener("click", async () => {
    try {
      const { studioModeEnabled } = await obs.call("GetStudioModeEnabled");
      await obs.call("SetStudioModeEnabled", { studioModeEnabled: !studioModeEnabled });
      log(studioModeEnabled ? "Studio mode off" : "Studio mode on");
      setTimeout(refreshStudioMode, 400);
    } catch (err) {
      toast("สลับ Studio Mode ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
}
if (el.previewScene) {
  el.previewScene.addEventListener("change", async () => {
    try {
      await obs.call("SetCurrentPreviewScene", { sceneName: el.previewScene.value });
    } catch (err) { toast("ตั้งฉากพรีวิวไม่สำเร็จ", true); }
  });
}
if (el.takeBtn) {
  el.takeBtn.addEventListener("click", async () => {
    try {
      await obs.call("TriggerStudioModeTransition");
      log("TAKE — preview sent to air");
    } catch (err) {
      toast("TAKE ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
}

/* ---------------- virtual camera ---------------- */
async function refreshVirtualCam() {
  if (!el.vcamBtn) return;
  try {
    const { outputActive } = await obs.call("GetVirtualCamStatus");
    el.vcamBtn.dataset.state = outputActive ? "on" : "off";
    el.vcamBtn.textContent = outputActive ? "📷 Virtual Cam: เปิด" : "📷 Virtual Cam: ปิด";
  } catch (_) {}
}
if (el.vcamBtn) {
  el.vcamBtn.addEventListener("click", async () => {
    try {
      await obs.call("ToggleVirtualCam");
      log("Virtual camera toggled");
      setTimeout(refreshVirtualCam, 400);
    } catch (err) {
      toast("สลับ Virtual Cam ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
}

/* ---------------- transition ----------------
   Applied to OBS itself, so an ordinary SetCurrentProgramScene cut uses it. */
/* Serialised: each apply is two dependent calls (set transition, then set its
   duration). Letting two applies overlap lets an older duration land after a
   newer one, so OBS ends up on a value the operator already moved away from. */
let transitionChain = Promise.resolve();

function applyTransition(name, durationMs) {
  transitionChain = transitionChain.then(async () => {
    try {
      if (name) await obs.call("SetCurrentSceneTransition", { transitionName: name });
      /* 0 is a legitimate duration, so test for null rather than truthiness. */
      if (durationMs != null) {
        await obs.call("SetCurrentSceneTransitionDuration", { transitionDuration: durationMs });
      }
    } catch (_) { /* transition may not exist in this OBS profile */ }
  });
  return transitionChain;
}

async function loadTransitions() {
  if (!el.transitionSelect) return;
  try {
    const { transitions, currentSceneTransitionName } = await obs.call("GetSceneTransitionList");
    const names = transitions.map((t) => t.transitionName);
    const s = await (await fetch("/api/state")).json();
    const wanted = (s.transition && s.transition.name) || currentSceneTransitionName;

    el.transitionSelect.innerHTML = names.map((n) => `<option value="${n}">${n}</option>`).join("");
    el.transitionSelect.value = names.includes(wanted) ? wanted : currentSceneTransitionName;
    if (el.transitionMs) el.transitionMs.value = (s.transition && s.transition.durationMs) || 300;

    await applyTransition(el.transitionSelect.value, Number(el.transitionMs && el.transitionMs.value) || 300);
  } catch (_) {}
}

function saveTransition() {
  const name = el.transitionSelect.value;
  const durationMs = Math.max(0, Number(el.transitionMs.value) || 0);
  applyTransition(name, durationMs);
  fetch("/api/state", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transition: { name, durationMs } }),
  }).catch(() => {});
  log(`Transition: ${name} ${durationMs}ms`);
}
if (el.transitionSelect) el.transitionSelect.addEventListener("change", saveTransition);
if (el.transitionMs) el.transitionMs.addEventListener("change", saveTransition);

/* ---------------- scene switch buttons ---------------- */
async function cutTo(slot, humanLabel) {
  const sceneName = state.sceneMap[slot];
  if (!sceneName) {
    toast(`ยังไม่ได้ตั้งค่าฉากสำหรับ "${humanLabel}" — กดตั้งค่าฉากก่อน`, true);
    openSceneSetup();
    return;
  }
  try {
    await obs.call("SetCurrentProgramScene", { sceneName });
    log(`Operator triggered manual cut: ${humanLabel} (${sceneName})`);
  } catch (err) {
    toast(`Failed to switch scene: ${err.message || err}`, true);
  }
}

el.btnNews.addEventListener("click", () => cutTo("news", "ตัดเข้าฉากเล่าข่าว"));
el.btnCamera.addEventListener("click", () => cutTo("camera", "ตัดเข้าฉากกล้องสด"));
el.btnAd.addEventListener("click", () => cutTo("ad", "ตัดเข้าโฆษณาเดี๋ยวนี้"));

/* ---------------- scene mapping (which real OBS scene each button cuts to) ---------------- */
/* The mapping lives on the server so every device shares it; localStorage is
   only read once, to carry over a mapping made before that change. */
function loadSceneMap() {
  try {
    const raw = localStorage.getItem(SCENEMAP_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return { news: "", camera: "", ad: "" };
}

function saveSceneMapToStorage() {
  try { localStorage.setItem(SCENEMAP_KEY, JSON.stringify(state.sceneMap)); } catch (_) {}
  fetch("/api/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenes: state.sceneMap }),
  }).catch(() => {});
}

/* Adopt the server's mapping when it has one; otherwise push this device's
   old localStorage mapping up so nothing is lost on the first run. */
async function syncSceneMapWithServer() {
  try {
    const s = await (await fetch("/api/state")).json();
    const remote = s.scenes || {};
    const hasRemote = remote.news || remote.camera || remote.ad;
    if (hasRemote) {
      state.sceneMap = { news: remote.news || "", camera: remote.camera || "", ad: remote.ad || "" };
      try { localStorage.setItem(SCENEMAP_KEY, JSON.stringify(state.sceneMap)); } catch (_) {}
    } else if (state.sceneMap.news || state.sceneMap.camera || state.sceneMap.ad) {
      saveSceneMapToStorage();
    }
    populateSceneSelects();
    refreshButtonMapState();
    if (state.currentScene) applyScene(state.currentScene, false);
  } catch (_) {}
}

function populateSceneSelects() {
  [["news", el.mapNews], ["camera", el.mapCamera], ["ad", el.mapAd]].forEach(([slot, select]) => {
    const mapped = state.sceneMap[slot];
    const known = state.sceneList.includes(mapped);

    /* If the mapped scene isn't in the current list — OBS still starting, the
       scene renamed, a momentary reconnect — keep it as an option instead of
       blanking the select. Otherwise pressing Save would quietly wipe a
       working mapping for every device. */
    const extra = mapped && !known
      ? `<option value="${mapped}">${mapped} (ไม่พบใน OBS ตอนนี้)</option>`
      : "";

    select.innerHTML = '<option value="">— เลือกฉาก —</option>' + extra +
      state.sceneList.map((name) => `<option value="${name}">${name}</option>`).join("");
    select.value = mapped || "";
  });
}

function refreshButtonMapState() {
  el.btnNews.classList.toggle("unmapped", !state.sceneMap.news);
  el.btnCamera.classList.toggle("unmapped", !state.sceneMap.camera);
  el.btnAd.classList.toggle("unmapped", !state.sceneMap.ad);
}

function openSceneSetup() {
  populateSceneSelects();
  el.sceneSetupModal.classList.remove("hidden");
}
function closeSceneSetup() { el.sceneSetupModal.classList.add("hidden"); }

el.btnSceneSetup.addEventListener("click", openSceneSetup);
el.closeSceneSetup.addEventListener("click", closeSceneSetup);
el.saveSceneMap.addEventListener("click", () => {
  state.sceneMap = { news: el.mapNews.value, camera: el.mapCamera.value, ad: el.mapAd.value };
  saveSceneMapToStorage();
  refreshButtonMapState();
  log("Operator updated scene mapping");
  toast("บันทึกการตั้งค่าฉากแล้ว");
  closeSceneSetup();
  if (state.currentScene) applyScene(state.currentScene, false);
});

/* ---------------- refresh the overlay inside OBS ----------------
   OBS's Browser Source caches the page, so after the overlay's HTML/JS
   changes it can keep rendering an older build — the graphics look stale
   or a new feature silently doesn't appear. This forces a no-cache reload
   of every browser source pointing at overlay.html. */
const elRefreshOverlay = $("btnRefreshOverlay");
if (elRefreshOverlay) {
  elRefreshOverlay.addEventListener("click", async () => {
    if (!state.connected) { toast("ยังไม่ได้เชื่อมต่อ OBS", true); return; }
    try {
      const { inputs } = await obs.call("GetInputList");
      const browsers = inputs.filter((i) => i.inputKind === "browser_source");
      let refreshed = 0;
      for (const input of browsers) {
        const s = await obs.call("GetInputSettings", { inputName: input.inputName }).catch(() => null);
        if (!s || !/overlay\.html/i.test(String(s.inputSettings.url || ""))) continue;
        await obs.call("PressInputPropertiesButton", {
          inputName: input.inputName, propertyName: "refreshnocache",
        });
        refreshed++;
      }
      if (refreshed) {
        toast(`รีเฟรช overlay แล้ว (${refreshed} source)`);
        log(`Refreshed ${refreshed} overlay browser source(s)`);
      } else {
        toast("ไม่พบ Browser Source ที่ชี้ไป overlay.html ใน OBS", true);
      }
    } catch (err) {
      toast("รีเฟรชไม่สำเร็จ: " + (err.message || err), true);
    }
  });
}

/* Settings on every page are already persisted as they change. Keep this
   familiar top-right control, but make that behaviour explicit rather than
   suggesting there is a required manual save step. */
if (el.saveBtn) {
  el.saveBtn.addEventListener("click", () => {
    toast("ระบบบันทึกการตั้งค่าให้อัตโนมัติอยู่แล้ว");
  });
}

/* ---------------- graphics live-state (ticker/lowerthird/countdown/ad-break) ----------------
   Server-side state (server.js /api/state, /api/events) is the source of truth so the
   overlay.html Browser Source and every open control tab render the same thing. Only the
   ad-break widget is rendered here in the shell — it must show up on every page's sidebar,
   not just the กราฟิก page. */
const gfx = { ticker: { text: "", active: false, speed: 6 }, adbreak: { active: false, endsAt: null, label: "" } };
const _gfxListeners = [];
function onGfxState(fn) { _gfxListeners.push(fn); fn(gfx); }

const elAdbreakBox = $("adbreakBox"), elAdbreakTime = $("adbreakTime"), elAdbreakLabel = $("adbreakLabel");

function renderAdbreak() {
  if (!elAdbreakBox) return;
  if (!gfx.adbreak.active || !gfx.adbreak.endsAt) { elAdbreakBox.classList.add("hidden"); return; }
  const remainMs = gfx.adbreak.endsAt - Date.now();
  if (remainMs <= 0) { elAdbreakBox.classList.add("hidden"); return; }
  elAdbreakBox.classList.remove("hidden");
  const secs = Math.ceil(remainMs / 1000);
  elAdbreakTime.textContent = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  elAdbreakLabel.textContent = gfx.adbreak.label || "";
}
setInterval(renderAdbreak, 1000);

function mergeInto(target, patch) {
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val && typeof val === "object" && !Array.isArray(val) &&
        target[key] && typeof target[key] === "object" && !Array.isArray(target[key])) {
      mergeInto(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}

/* ---------------- picture uploads ----------------
   Logos and photos are kept inside the shared state as data URIs, which is
   what makes them work on every device without a file store. A phone camera
   shot pasted in raw is several megabytes of that state, and every page load
   and every reconnect then has to carry it — which is what made the iPad
   crawl. Nothing here is ever shown larger than a few hundred pixels, so the
   picture is scaled down before it ever reaches the server. */
function readImageScaled(file, maxPx = 320) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("อ่านไฟล์ไม่ได้"));
    reader.onload = () => {
      const original = reader.result;
      const img = new Image();
      img.onerror = () => reject(new Error("ไฟล์นี้เปิดเป็นรูปไม่ได้"));
      img.onload = () => {
        const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        /* WebP keeps transparency at a fraction of PNG's size; Safari hands
           back a PNG instead of failing, which is still fine. */
        let out = canvas.toDataURL("image/webp", 0.9);
        if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/png");
        resolve(out.length < original.length ? out : original);
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}

function connectGfxStream() {
  try {
    const es = new EventSource("/api/events");
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        /* "f" is the full state, sent once on connect; "p" is just the patch
           the server merged. Page scripts read whole sections off `gfx`, so
           patches have to be merged in rather than assigned over. */
        mergeInto(gfx, msg.s || msg);
        renderAdbreak();
        _gfxListeners.forEach((fn) => fn(gfx));
      } catch (_) {}
    };
    es.onerror = () => { /* browser auto-reconnects EventSource */ };
  } catch (_) {}
}
connectGfxStream();

/* ---------------- init ---------------- */
enhanceSetup();
enhanceTopbar();
el.connectBtn.addEventListener("click", () => connect(false));
el.password.addEventListener("keydown", (event) => {
  if (event.key === "Enter") connect(false);
});
const savedHost = loadConn();
if (savedHost) connect(true);

/* expose for page-specific scripts */
window.TVA = { obs, state, el, log, toast, onReady, cutTo, gfx, onGfxState, readImageScaled };
