"use strict";
/* ============================================================
   เล่าข่าว (News Reporter) — media grid.
   Lists OBS image/video sources, lets the operator click one to
   show it in the mapped "news" scene (toggles that scene item's
   visibility, hides the other tracked media items in that scene).
   OBS itself is the source of truth: SceneItemEnableStateChanged
   keeps every open tab/device in sync automatically.
   ============================================================ */
/* NOTE: shell.js is a classic (non-module) script that already declares global
   bindings named obs/state/el/log/toast/onReady — destructuring those same names
   here would throw "Identifier has already been declared" and silently kill this
   whole script. Go through the TVA namespace object instead. */
const TVA = window.TVA;

const grid = document.getElementById("mediaGrid");
const btnRefresh = document.getElementById("btnRefreshMedia");

const KIND_LABEL = { image_source: "ภาพ", ffmpeg_source: "วีดีโอ" };
let mediaItems = []; // [{name, kind}]

/* Only media that actually sits inside the news scene is offered.
   Listing every media source in OBS looked richer but most tiles could not
   work: clicking one only shows it if it is an item of that scene, so
   anything living elsewhere (the replay player, the music source) just
   produced an error. */
async function loadMediaGrid() {
  grid.innerHTML = '<div class="empty-note">กำลังโหลด…</div>';
  const sceneName = TVA.state.sceneMap.news;
  if (!sceneName) {
    grid.innerHTML = '<div class="empty-note">ยังไม่ได้ตั้งค่าฉากเล่าข่าว — กด "⚙️ ตั้งค่าฉาก" ทางขวาก่อน</div>';
    return;
  }
  try {
    const [{ sceneItems }, { inputs }] = await Promise.all([
      TVA.obs.call("GetSceneItemList", { sceneName }),
      TVA.obs.call("GetInputList"),
    ]);
    const kindOf = new Map(inputs.map((i) => [i.inputName, i.inputKind]));

    mediaItems = sceneItems
      .filter((it) => kindOf.get(it.sourceName) === "image_source" || kindOf.get(it.sourceName) === "ffmpeg_source")
      .map((it) => ({ name: it.sourceName, kind: kindOf.get(it.sourceName), sceneItemId: it.sceneItemId }));

    if (!mediaItems.length) {
      grid.innerHTML = `<div class="empty-note">ฉากเล่าข่าว "${sceneName}" ยังไม่มีภาพ/วิดีโออยู่ข้างใน<br>เพิ่ม Image Source หรือ Media Source เข้าไปในฉากนี้ใน OBS แล้วกด "ดึงข้อมูลสื่อจาก OBS ใหม่"</div>`;
      return;
    }

    const activeNames = new Set(
      sceneItems.filter((it) => it.sceneItemEnabled && mediaItems.some((m) => m.name === it.sourceName)).map((it) => it.sourceName)
    );
    grid.innerHTML = "";
    for (const item of mediaItems) grid.appendChild(buildTile(item, activeNames.has(item.name)));
    // thumbnails load in the background, so the grid is usable immediately
    for (const item of mediaItems) loadThumb(item.name);
  } catch (err) {
    grid.innerHTML = `<div class="empty-note">โหลดรายการสื่อไม่สำเร็จ: ${err.message || err}</div>`;
  }
}

function buildTile(item, active) {
  const tile = document.createElement("button");
  tile.className = "media-tile" + (active ? " active" : "");
  tile.dataset.name = item.name;
  tile.innerHTML =
    `<div class="media-thumb" id="thumb-${cssId(item.name)}"><span class="media-thumb-fallback">${item.kind === "image_source" ? "🖼️" : "🎬"}</span></div>` +
    `<span class="media-badge">${KIND_LABEL[item.kind]}</span>` +
    `<span class="media-name">${item.name}</span>`;
  tile.addEventListener("click", () => selectMedia(item.name));
  return tile;
}

function cssId(name) { return name.replace(/[^a-zA-Z0-9_-]/g, "_"); }

async function loadThumb(name) {
  try {
    const { imageData } = await TVA.obs.call("GetSourceScreenshot", {
      sourceName: name, imageFormat: "jpg", imageWidth: 320, imageHeight: 180,
    });
    const box = document.getElementById(`thumb-${cssId(name)}`);
    if (box) box.style.backgroundImage = `url(${imageData})`;
  } catch (_) { /* leave fallback icon */ }
}

async function selectMedia(name) {
  const sceneName = TVA.state.sceneMap.news;
  if (!sceneName) {
    TVA.toast('ยังไม่ได้ตั้งค่าฉากเล่าข่าว — กด "ตั้งค่าฉาก" ก่อน', true);
    return;
  }
  try {
    /* Re-read the scene so a source added or removed in OBS since the grid
       was built doesn't get a stale item id. */
    const { sceneItems } = await TVA.obs.call("GetSceneItemList", { sceneName });
    const tracked = new Set(mediaItems.map((m) => m.name));
    if (!sceneItems.some((i) => i.sourceName === name)) {
      TVA.toast(`"${name}" ไม่อยู่ในฉาก "${sceneName}" แล้ว — กดรีเฟรชรายการสื่อ`, true);
      loadMediaGrid();
      return;
    }
    for (const item of sceneItems) {
      if (!tracked.has(item.sourceName)) continue;
      const shouldShow = item.sourceName === name;
      if (item.sceneItemEnabled !== shouldShow) {
        await TVA.obs.call("SetSceneItemEnabled", { sceneName, sceneItemId: item.sceneItemId, sceneItemEnabled: shouldShow });
      }
    }
    TVA.log(`Displaying media: ${name}`);
  } catch (err) {
    TVA.toast(`สลับสื่อไม่สำเร็จ: ${err.message || err}`, true);
  }
}

TVA.obs.on("SceneItemEnableStateChanged", (data) => {
  if (data.sceneName !== TVA.state.sceneMap.news) return;
  document.querySelectorAll(".media-tile").forEach((tile) => {
    if (tile.dataset.name === data.sourceName) tile.classList.toggle("active", data.sceneItemEnabled);
  });
});

btnRefresh.addEventListener("click", loadMediaGrid);

/* Re-read the grid after the operator remaps the news scene, otherwise it
   keeps offering the previous scene's media. */
const saveSceneMapBtn = document.getElementById("saveSceneMap");
if (saveSceneMapBtn) saveSceneMapBtn.addEventListener("click", () => setTimeout(loadMediaGrid, 300));

TVA.onReady(loadMediaGrid);
