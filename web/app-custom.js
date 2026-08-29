"use strict";
/* ============================================================
   กราฟิก HTML เอง — pages written outside this project.

   Someone drops an .html file into web/custom and it shows up here. The panel
   never interprets the file: all it does is hand OBS the right URL, create the
   Browser Source once, and then flip that source on and off like any other
   graphic. That keeps the authoring completely free-form — whoever builds the
   page only has to know a URL.

   IIFE-wrapped: shell.js declares its own top-level $/el/state in the same
   global scope.
   ============================================================ */
(function () {
const TVA = window.TVA;
const byId = (id) => document.getElementById(id);

const ui = {
  list: byId("cgList"),
  refresh: byId("cgRefresh"),
  dir: byId("cgDir"),
  scene: byId("cgScene"),
};

/* One source per file, named after it, so the same file always maps back to
   the same OBS source no matter which device added it. */
const sourceNameFor = (file) => `HTML: ${file}`;
const urlFor = (file) => `http://localhost:4600/custom/${encodeURIComponent(file)}`;

let files = [];

/* ---------------- OBS side ---------------- */
async function scenesList() {
  const { scenes } = await TVA.obs.call("GetSceneList");
  return scenes.map((s) => s.sceneName).reverse();
}

async function refreshScenes() {
  try {
    const names = await scenesList();
    const keep = ui.scene.value;
    ui.scene.innerHTML = "";
    names.forEach((n) => {
      const o = document.createElement("option");
      o.value = n; o.textContent = n;
      ui.scene.appendChild(o);
    });
    if (names.includes(keep)) ui.scene.value = keep;
    else {
      const { currentProgramSceneName } = await TVA.obs.call("GetCurrentProgramScene");
      if (names.includes(currentProgramSceneName)) ui.scene.value = currentProgramSceneName;
    }
  } catch (_) { /* not connected yet; bootstrap calls this again */ }
}

/* Returns the scene item id of this file's source in the chosen scene, or null
   when it isn't in that scene at all. */
async function findItem(sceneName, sourceName) {
  const { sceneItems } = await TVA.obs.call("GetSceneItemList", { sceneName });
  const item = sceneItems.find((i) => i.sourceName === sourceName);
  return item ? item.sceneItemId : null;
}

async function addToObs(file) {
  const sceneName = ui.scene.value;
  if (!sceneName) { TVA.toast("ยังไม่ได้เลือกฉาก", true); return; }
  const sourceName = sourceNameFor(file);

  const { inputs } = await TVA.obs.call("GetInputList");
  const exists = inputs.some((i) => i.inputName === sourceName);

  if (!exists) {
    await TVA.obs.call("CreateInput", {
      sceneName,
      inputName: sourceName,
      inputKind: "browser_source",
      inputSettings: {
        url: urlFor(file),
        width: 1920,
        height: 1080,
        /* Without this the page keeps running while off screen, and a graphic
           that animates on show would already be half-way through. */
        shutdown: true,
        restart_when_active: true,
      },
      sceneItemEnabled: false,
    });
    TVA.toast(`สร้าง Browser Source "${sourceName}" ในฉาก ${sceneName}`);
    TVA.log(`Created browser source for ${file}`);
  } else if ((await findItem(sceneName, sourceName)) === null) {
    /* The source exists but not in this scene — add the existing one rather
       than making a second copy with the same content. */
    await TVA.obs.call("CreateSceneItem", { sceneName, sourceName, sceneItemEnabled: false });
    TVA.toast(`เพิ่ม "${sourceName}" เข้าฉาก ${sceneName}`);
  } else {
    TVA.toast(`"${sourceName}" อยู่ในฉาก ${sceneName} อยู่แล้ว`);
  }
  await render();
}

async function toggle(file) {
  const sceneName = ui.scene.value;
  const sourceName = sourceNameFor(file);
  const id = await findItem(sceneName, sourceName);
  if (id === null) { TVA.toast("ยังไม่ได้เพิ่มเข้าฉากนี้ — กด “เพิ่มเข้า OBS” ก่อน", true); return; }
  const { sceneItemEnabled } = await TVA.obs.call("GetSceneItemEnabled", { sceneName, sceneItemId: id });
  await TVA.obs.call("SetSceneItemEnabled", { sceneName, sceneItemId: id, sceneItemEnabled: !sceneItemEnabled });
  TVA.log(`${!sceneItemEnabled ? "Showing" : "Hiding"} ${file}`);
  await render();
}

/* A page edited on disk keeps serving the old build out of the Browser
   Source's cache, exactly like the overlay does. */
async function refreshSource(file) {
  const sourceName = sourceNameFor(file);
  try {
    await TVA.obs.call("PressInputPropertiesButton", { inputName: sourceName, propertyName: "refreshnocache" });
    TVA.toast(`รีเฟรช "${file}" ใน OBS แล้ว`);
  } catch (err) {
    TVA.toast("รีเฟรชไม่สำเร็จ: " + (err.message || err), true);
  }
}

/* ---------------- list ---------------- */
async function loadFiles() {
  try {
    const res = await fetch("/api/custom-graphics");
    const data = await res.json();
    files = data.files || [];
    ui.dir.textContent = data.dir || "";
  } catch (err) {
    files = [];
    TVA.toast("อ่านรายการไฟล์ไม่ได้: " + (err.message || err), true);
  }
}

function row(file, status) {
  const card = document.createElement("div");
  card.className = "gfx-card cg-card" + (status === "on" ? " on-air" : "");

  const head = document.createElement("div");
  head.className = "gfx-row";
  const name = document.createElement("strong");
  name.textContent = file.name;
  const badge = document.createElement("span");
  badge.className = "var-status" + (status === "on" ? " live" : "");
  badge.textContent = status === "on" ? "กำลังออกอากาศ"
    : status === "off" ? "อยู่ในฉากแล้ว (ซ่อนอยู่)"
    : "ยังไม่ได้เพิ่มเข้าฉากนี้";
  head.appendChild(name);
  head.appendChild(badge);
  card.appendChild(head);

  const urlRow = document.createElement("div");
  urlRow.className = "gfx-row";
  const url = document.createElement("code");
  url.className = "cg-url";
  url.textContent = urlFor(file.name);
  const copy = document.createElement("button");
  copy.className = "btn-ghost cg-btn";
  copy.textContent = "📋 คัดลอก URL";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(urlFor(file.name));
      TVA.toast("คัดลอกแล้ว");
    } catch (_) {
      /* Clipboard is blocked over plain http on some devices; showing the text
         is still better than a silent failure. */
      TVA.toast(urlFor(file.name));
    }
  });
  urlRow.appendChild(url);
  urlRow.appendChild(copy);
  card.appendChild(urlRow);

  const actions = document.createElement("div");
  actions.className = "gfx-row";

  if (status === null) {
    const add = document.createElement("button");
    add.className = "btn-blue";
    add.textContent = "➕ เพิ่มเข้า OBS";
    add.addEventListener("click", () => addToObs(file.name).catch((e) => TVA.toast(e.message || String(e), true)));
    actions.appendChild(add);
  } else {
    const show = document.createElement("button");
    show.className = status === "on" ? "btn-stop" : "btn-go";
    show.textContent = status === "on" ? "⏹ เอาออก" : "▶ ขึ้นจอ";
    show.addEventListener("click", () => toggle(file.name).catch((e) => TVA.toast(e.message || String(e), true)));
    actions.appendChild(show);
  }

  const reload = document.createElement("button");
  reload.className = "btn-ghost cg-btn";
  reload.textContent = "🔄 รีเฟรชใน OBS";
  reload.addEventListener("click", () => refreshSource(file.name));
  actions.appendChild(reload);

  const open = document.createElement("a");
  open.className = "btn-ghost cg-btn";
  open.href = `custom/${encodeURIComponent(file.name)}`;
  open.target = "_blank";
  open.rel = "noopener";
  open.textContent = "👁 เปิดดูในเบราว์เซอร์";
  actions.appendChild(open);

  card.appendChild(actions);
  return card;
}

async function render() {
  ui.list.innerHTML = "";

  if (!files.length) {
    const empty = document.createElement("p");
    empty.className = "news-sub";
    empty.textContent = "ยังไม่มีไฟล์ — วางไฟล์ .html ไว้ในโฟลเดอร์ด้านบน แล้วกด 🔄";
    ui.list.appendChild(empty);
    return;
  }

  /* Ask OBS once which of these are in the selected scene, so each card can
     show what it actually is rather than a generic button. */
  let items = [];
  try {
    const sceneName = ui.scene.value;
    if (sceneName) items = (await TVA.obs.call("GetSceneItemList", { sceneName })).sceneItems;
  } catch (_) { /* not connected: every card falls back to "not added" */ }

  for (const f of files) {
    const item = items.find((i) => i.sourceName === sourceNameFor(f.name));
    const status = !item ? null : (item.sceneItemEnabled ? "on" : "off");
    ui.list.appendChild(row(f, status));
  }
}

/* ---------------- wiring ---------------- */
ui.refresh.addEventListener("click", async () => {
  await loadFiles();
  await refreshScenes();
  await render();
  TVA.toast(`เจอ ${files.length} ไฟล์`);
});

ui.scene.addEventListener("change", () => render());

TVA.onReady(async () => {
  await refreshScenes();
  await render();
});

/* OBS is the source of truth for what is on air, so mirror its own events
   instead of guessing after each click. */
TVA.obs.on("SceneItemEnableStateChanged", () => render());
TVA.obs.on("CurrentProgramSceneChanged", () => render());

loadFiles().then(render);
})();
