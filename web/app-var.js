"use strict";
/* ============================================================
   CONTROL VAR — replay review and slow-motion playout.

   Flow: OBS's Replay Buffer holds the last N seconds. "SAVE REPLAY
   BUFFER" flushes it to a file; the file is previewed here in a
   <video>, the operator marks IN/OUT, then a speed button loads the
   clip into a mapped OBS media source and cuts the program to the
   replay scene. A poll watches the media cursor and either loops
   back to IN or returns to live when it passes OUT.

   IIFE-wrapped: shell.js declares its own top-level $/el/state/etc in
   the same global scope, and re-declaring any of them is a parse-time
   error that kills this whole file silently.
   ============================================================ */
(function () {
const TVA = window.TVA;
const byId = (id) => document.getElementById(id);

const MAP_KEY = "tvauto.replaymap";
const REPLAY_SCENE = "🔁 Replay";
const REPLAY_SOURCE = "Replay Player";

let map = loadMap();            // { scene, source }
let files = [];                 // [{name,size,mtime}]
let current = { file: "", inSec: 0, outSec: 0, loop: true };
let liveScene = null;           // scene to return to when the replay ends
let watchTimer = null;

function loadMap() {
  try {
    const raw = localStorage.getItem(MAP_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return { scene: "", source: "" };
}
function saveMap() {
  try { localStorage.setItem(MAP_KEY, JSON.stringify(map)); } catch (_) {}
}

const ui = {
  scene: byId("replayScene"), source: byId("replaySource"), autoCreate: byId("autoCreate"),
  bufferStatus: byId("bufferStatus"), bufferToggle: byId("bufferToggle"), dirLabel: byId("replayDirLabel"),
  video: byId("varVideo"), cur: byId("varCur"), dur: byId("varDur"),
  track: byId("varTrack"), range: byId("varRange"), markInEl: byId("varMarkIn"), markOutEl: byId("varMarkOut"),
  saveBuffer: byId("saveBuffer"),
  markIn: byId("markIn"), markOut: byId("markOut"), markReset: byId("markReset"), loopToggle: byId("loopToggle"),
  readout: byId("varReadout"),
  stopReplay: byId("stopReplay"), refreshFiles: byId("refreshFiles"), filesBox: byId("varFiles"),
};

function fmt(sec) {
  if (!isFinite(sec)) return "0:00";
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

async function patchReplay(partial) {
  try {
    await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ replay: partial }),
    });
  } catch (_) {}
}

/* ---------------- setup: scene / source mapping ---------------- */
function fillSelect(select, values, chosen, emptyLabel) {
  select.innerHTML = `<option value="">${emptyLabel}</option>` +
    values.map((v) => `<option value="${v}">${v}</option>`).join("");
  select.value = values.includes(chosen) ? chosen : "";
}

async function refreshMappingOptions() {
  fillSelect(ui.scene, TVA.state.sceneList || [], map.scene, "— เลือกฉาก —");
  try {
    const { inputs } = await TVA.obs.call("GetInputList");
    const media = inputs.filter((i) => i.inputKind === "ffmpeg_source").map((i) => i.inputName);
    fillSelect(ui.source, media, map.source, "— เลือก Media Source —");
  } catch (_) {}
}

ui.scene.addEventListener("change", () => { map.scene = ui.scene.value; saveMap(); });
ui.source.addEventListener("change", () => { map.source = ui.source.value; saveMap(); });

ui.autoCreate.addEventListener("click", async () => {
  try {
    const { scenes } = await TVA.obs.call("GetSceneList");
    if (!scenes.some((s) => s.sceneName === REPLAY_SCENE)) {
      await TVA.obs.call("CreateScene", { sceneName: REPLAY_SCENE });
    }
    const { inputs } = await TVA.obs.call("GetInputList");
    if (!inputs.some((i) => i.inputName === REPLAY_SOURCE)) {
      await TVA.obs.call("CreateInput", {
        sceneName: REPLAY_SCENE,
        inputName: REPLAY_SOURCE,
        inputKind: "ffmpeg_source",
        inputSettings: { is_local_file: true, local_file: "", looping: false, speed_percent: 100 },
        sceneItemEnabled: true,
      });
    }
    map = { scene: REPLAY_SCENE, source: REPLAY_SOURCE };
    saveMap();
    await TVA.obs.call("GetSceneList").then((r) => { TVA.state.sceneList = r.scenes.map((s) => s.sceneName).reverse(); });
    await refreshMappingOptions();
    TVA.toast(`สร้างฉาก "${REPLAY_SCENE}" + source "${REPLAY_SOURCE}" แล้ว`);
    TVA.log("Created replay scene and media source");
  } catch (err) {
    TVA.toast("สร้างไม่สำเร็จ: " + (err.message || err), true);
  }
});

/* ---------------- replay buffer ---------------- */
async function refreshBufferStatus() {
  try {
    const { outputActive } = await TVA.obs.call("GetReplayBufferStatus");
    ui.bufferStatus.textContent = `Replay Buffer: ${outputActive ? "กำลังทำงาน" : "ปิดอยู่"}`;
    ui.bufferStatus.classList.toggle("on", outputActive);
    ui.bufferToggle.disabled = false;
    ui.bufferToggle.textContent = outputActive ? "หยุด Replay Buffer" : "เริ่ม Replay Buffer";
  } catch (err) {
    /* Code 604 = the replay buffer is switched off in OBS's own Output
       settings. No WebSocket request can enable it, so say where to click. */
    ui.bufferStatus.classList.remove("on");
    ui.bufferStatus.textContent = err && err.code === 604
      ? "Replay Buffer ยังไม่ได้เปิดใน OBS — ไปที่ Settings → Output → ติ๊ก Enable Replay Buffer แล้วกดรีเฟรช"
      : "Replay Buffer: อ่านสถานะไม่ได้";
    ui.bufferToggle.disabled = true;
  }
}

ui.bufferToggle.addEventListener("click", async () => {
  try {
    const { outputActive } = await TVA.obs.call("GetReplayBufferStatus");
    await TVA.obs.call(outputActive ? "StopReplayBuffer" : "StartReplayBuffer");
    TVA.log(outputActive ? "Replay buffer stopped" : "Replay buffer started");
    setTimeout(refreshBufferStatus, 400);
  } catch (err) {
    TVA.toast("สลับ Replay Buffer ไม่สำเร็จ: " + (err.message || err), true);
  }
});

ui.saveBuffer.addEventListener("click", async () => {
  try {
    await TVA.obs.call("SaveReplayBuffer");
    TVA.log("Replay buffer saved");
    TVA.toast("กำลังบันทึกรีเพลย์…");
  } catch (err) {
    TVA.toast("บันทึกรีเพลย์ไม่สำเร็จ (เปิด Replay Buffer หรือยัง?)", true);
  }
});

/* OBS reports the written path here — reload the list and open the new clip. */
TVA.obs.on("ReplayBufferSaved", (data) => {
  const name = String(data.savedReplayPath || "").split(/[\\/]/).pop();
  TVA.log(`Replay saved: ${name}`);
  setTimeout(() => loadFileList(name), 600);
});

/* ---------------- files ---------------- */
async function loadFileList(autoOpen) {
  try {
    const res = await fetch("/api/replays");
    const data = await res.json();
    files = data.files || [];
    ui.dirLabel.textContent = data.dir ? `โฟลเดอร์: ${data.dir}` : "ยังไม่รู้โฟลเดอร์บันทึก";
    renderFiles();
    if (autoOpen && files.some((f) => f.name === autoOpen)) openFile(autoOpen);
  } catch (err) {
    ui.filesBox.innerHTML = `<div class="empty-note">โหลดรายการไม่สำเร็จ: ${err.message || err}</div>`;
  }
}

function renderFiles() {
  if (!files.length) {
    ui.filesBox.innerHTML = '<div class="empty-note">ยังไม่มีไฟล์รีเพลย์ — กด "SAVE REPLAY BUFFER" ระหว่างถ่ายทอด</div>';
    return;
  }
  ui.filesBox.innerHTML = "";
  for (const f of files) {
    const row = document.createElement("div");
    row.className = "var-file-row" + (f.name === current.file ? " active" : "");

    const label = document.createElement("span");
    label.className = "var-file-name";
    label.textContent = `🎞 ${f.name}`;

    const meta = document.createElement("span");
    meta.className = "var-file-meta";
    meta.textContent = `${(f.size / 1048576).toFixed(1)} MB`;

    const load = document.createElement("button");
    load.className = "btn-blue var-file-btn";
    load.textContent = "Load";
    load.addEventListener("click", () => openFile(f.name));

    const del = document.createElement("button");
    del.className = "btn-stop var-file-btn";
    del.textContent = "Del";
    del.addEventListener("click", () => deleteFile(f.name));

    row.appendChild(label); row.appendChild(meta); row.appendChild(load); row.appendChild(del);
    ui.filesBox.appendChild(row);
  }
}

function openFile(name) {
  current.file = name;
  current.inSec = 0;
  current.outSec = 0;
  ui.video.src = `/api/replay-file?name=${encodeURIComponent(name)}`;
  ui.video.load();
  renderFiles();
  renderMarks();
  patchReplay({ file: name, inSec: 0, outSec: 0 });
  TVA.log(`Replay loaded: ${name}`);
}

async function deleteFile(name) {
  try {
    /* OBS keeps the clip open as long as the media source points at it, so a
       straight unlink fails with EBUSY. Release it first if it's the loaded
       one — and drop the <video> src too, which also holds a read handle. */
    if (map.source) {
      const settings = await TVA.obs.call("GetInputSettings", { inputName: map.source }).catch(() => null);
      const loaded = settings && String(settings.inputSettings.local_file || "").split(/[\\/]/).pop();
      if (loaded === name) {
        await TVA.obs.call("TriggerMediaInputAction", {
          inputName: map.source, mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP",
        }).catch(() => {});
        await TVA.obs.call("SetInputSettings", {
          inputName: map.source, inputSettings: { local_file: "" }, overlay: true,
        }).catch(() => {});
      }
    }
    if (current.file === name) {
      current.file = "";
      ui.video.removeAttribute("src");
      ui.video.load();
    }
    await new Promise((r) => setTimeout(r, 300)); // let OBS release the handle

    const res = await fetch("/api/replay-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "ลบไม่สำเร็จ");
    TVA.log(`Replay deleted: ${name}`);
    loadFileList();
  } catch (err) {
    const msg = /EBUSY|EPERM/.test(String(err.message))
      ? "ลบไม่ได้ — ไฟล์กำลังถูกเปิดใช้อยู่ (หยุดรีเพลย์/ปิดไฟล์ใน OBS ก่อน)"
      : "ลบไฟล์ไม่สำเร็จ: " + (err.message || err);
    TVA.toast(msg, true);
  }
}

ui.refreshFiles.addEventListener("click", () => loadFileList());

/* ---------------- marks ---------------- */
function renderMarks() {
  const dur = ui.video.duration;
  ui.readout.textContent = `IN: ${current.inSec.toFixed(2)}s | OUT: ${current.outSec.toFixed(2)}s`;
  if (!isFinite(dur) || dur <= 0) {
    ui.range.style.left = "0%"; ui.range.style.width = "0%";
    ui.markInEl.style.left = "0%"; ui.markOutEl.style.left = "0%";
    return;
  }
  const inPct = (current.inSec / dur) * 100;
  const outPct = ((current.outSec || dur) / dur) * 100;
  ui.range.style.left = `${inPct}%`;
  ui.range.style.width = `${Math.max(0, outPct - inPct)}%`;
  ui.markInEl.style.left = `${inPct}%`;
  ui.markOutEl.style.left = `${outPct}%`;
}

ui.video.addEventListener("loadedmetadata", () => {
  ui.dur.textContent = fmt(ui.video.duration);
  if (!current.outSec) current.outSec = ui.video.duration;
  renderMarks();
});
ui.video.addEventListener("timeupdate", () => { ui.cur.textContent = fmt(ui.video.currentTime); });

ui.track.addEventListener("click", (ev) => {
  const dur = ui.video.duration;
  if (!isFinite(dur) || dur <= 0) return;
  const rect = ui.track.getBoundingClientRect();
  ui.video.currentTime = ((ev.clientX - rect.left) / rect.width) * dur;
});

ui.markIn.addEventListener("click", () => {
  current.inSec = ui.video.currentTime || 0;
  if (current.outSec && current.outSec < current.inSec) current.outSec = ui.video.duration || current.inSec;
  renderMarks();
  patchReplay({ inSec: current.inSec, outSec: current.outSec });
  TVA.log(`Mark IN ${current.inSec.toFixed(2)}s`);
});
ui.markOut.addEventListener("click", () => {
  current.outSec = ui.video.currentTime || 0;
  if (current.outSec < current.inSec) current.inSec = 0;
  renderMarks();
  patchReplay({ inSec: current.inSec, outSec: current.outSec });
  TVA.log(`Mark OUT ${current.outSec.toFixed(2)}s`);
});
ui.markReset.addEventListener("click", () => {
  current.inSec = 0;
  current.outSec = ui.video.duration || 0;
  renderMarks();
  patchReplay({ inSec: 0, outSec: current.outSec });
});
ui.loopToggle.addEventListener("click", () => {
  current.loop = !current.loop;
  ui.loopToggle.dataset.on = String(current.loop);
  ui.loopToggle.textContent = current.loop ? "🔁 Loop: ON" : "🔁 Loop: OFF";
  ui.loopToggle.className = current.loop ? "btn-go" : "btn-ghost";
  patchReplay({ loop: current.loop });
});

/* ---------------- playout to OBS ---------------- */
function replayFilePath(name) {
  const dirLabel = ui.dirLabel.textContent.replace(/^โฟลเดอร์:\s*/, "");
  if (!dirLabel) return "";
  const sep = dirLabel.includes("\\") ? "\\" : "/";
  return dirLabel.replace(/[\\/]+$/, "") + sep + name;
}

/* Best guess at the scene the show should be on when the replay finishes:
   whatever is live now, unless that is the replay scene, then the configured
   live-camera scene, then any other scene that isn't the replay. */
function pickLiveScene() {
  const cur = TVA.state.currentScene;
  if (cur && cur !== map.scene) return cur;
  const cam = TVA.state.sceneMap && TVA.state.sceneMap.camera;
  if (cam && cam !== map.scene) return cam;
  return (TVA.state.sceneList || []).find((s) => s !== map.scene) || "";
}

async function playAt(speed) {
  if (!current.file) { TVA.toast("ยังไม่ได้เลือกไฟล์รีเพลย์", true); return; }
  if (!map.scene || !map.source) {
    TVA.toast('ยังไม่ได้ตั้งค่าฉาก/Media Source — กด "สร้างให้อัตโนมัติ" ก่อน', true);
    return;
  }
  const fullPath = replayFilePath(current.file);
  if (!fullPath) { TVA.toast("ยังไม่รู้โฟลเดอร์บันทึกของ OBS", true); return; }

  try {
    /* Remember where to cut back to — but never the replay scene itself.
       If the program is already sitting on it (e.g. a previous replay was
       left on air, or this page was reloaded mid-replay), storing it would
       make "return to live" a no-op and strand the show on the replay. */
    if (!liveScene) liveScene = pickLiveScene();

    await TVA.obs.call("SetInputSettings", {
      inputName: map.source,
      inputSettings: { is_local_file: true, local_file: fullPath, looping: false, speed_percent: speed },
      overlay: true,
    });
    await TVA.obs.call("TriggerMediaInputAction", {
      inputName: map.source,
      mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
    });
    /* Seek after the restart: the source needs to be playing before the
       cursor can be set, otherwise OBS ignores it. */
    setTimeout(() => {
      TVA.obs.call("SetMediaInputCursor", { inputName: map.source, mediaCursor: Math.round(current.inSec * 1000) }).catch(() => {});
    }, 250);

    await TVA.obs.call("SetCurrentProgramScene", { sceneName: map.scene });
    startWatch();
    patchReplay({ playing: true, speed });
    TVA.log(`Replay playout ${speed}% — ${current.file} (${current.inSec.toFixed(2)}s → ${current.outSec.toFixed(2)}s)`);
  } catch (err) {
    TVA.toast("เล่นรีเพลย์ไม่สำเร็จ: " + (err.message || err), true);
  }
}

document.querySelectorAll(".play-speed").forEach((btn) => {
  btn.addEventListener("click", () => playAt(Number(btn.dataset.speed)));
});

/* Watches the media cursor so OUT actually means something: loop back to
   IN, or end the replay and return to the live scene. */
function startWatch() {
  stopWatch();
  watchTimer = setInterval(async () => {
    if (!current.outSec) return;
    try {
      const st = await TVA.obs.call("GetMediaInputStatus", { inputName: map.source });
      const cursorSec = (st.mediaCursor || 0) / 1000;
      const ended = st.mediaState === "OBS_MEDIA_STATE_ENDED" || st.mediaState === "OBS_MEDIA_STATE_STOPPED";
      if (cursorSec >= current.outSec || ended) {
        TVA.log(current.loop ? `Replay looped at ${current.outSec.toFixed(2)}s` : "Replay reached OUT");
        if (current.loop) await loopBackToIn(ended);
        else returnToLive();
      }
    } catch (_) {}
  }, 250);
}
function stopWatch() { clearInterval(watchTimer); watchTimer = null; }

/* Looping back to IN.
   While the clip is still rolling, just move the cursor — restarting first
   would put the very start of the file on air for the moment between the
   restart and the seek, which is visible on the program feed. A RESTART is
   only needed once the source has actually ended, since a stopped source
   ignores a cursor move. */
async function loopBackToIn(hasEnded) {
  const cursorMs = Math.round(current.inSec * 1000);
  try {
    if (hasEnded) {
      await TVA.obs.call("TriggerMediaInputAction", {
        inputName: map.source, mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
      });
      await new Promise((r) => setTimeout(r, 200));
    }
    await TVA.obs.call("SetMediaInputCursor", { inputName: map.source, mediaCursor: cursorMs });
  } catch (_) {}
}

/* Safety net. The OUT point needs a poll (OBS has no "cursor passed X" event),
   and a browser throttles timers hard in a background tab — so if this page
   isn't focused the clip can sail past OUT. This event always fires, so at
   worst the replay ends at the end of the file instead of hanging on air. */
TVA.obs.on("MediaInputPlaybackEnded", (data) => {
  if (!watchTimer || data.inputName !== map.source) return;
  if (current.loop) loopBackToIn(true);
  else returnToLive();
});

async function returnToLive() {
  stopWatch();
  try {
    await TVA.obs.call("TriggerMediaInputAction", {
      inputName: map.source, mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP",
    }).catch(() => {});
    const back = (liveScene && liveScene !== map.scene) ? liveScene : pickLiveScene();
    if (back) await TVA.obs.call("SetCurrentProgramScene", { sceneName: back });
    liveScene = null;
    patchReplay({ playing: false });
    TVA.log(back ? `Replay stopped — returned to ${back}` : "Replay stopped (no scene to return to)");
  } catch (err) {
    TVA.toast("กลับไป live ไม่สำเร็จ: " + (err.message || err), true);
  }
}
ui.stopReplay.addEventListener("click", returnToLive);

/* ---------------- init ---------------- */
TVA.onReady(async () => {
  await refreshMappingOptions();
  refreshBufferStatus();
  try {
    const { recordDirectory } = await TVA.obs.call("GetRecordDirectory");
    await fetch("/api/replay-dir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: recordDirectory }),
    });
  } catch (err) {
    TVA.toast("อ่านโฟลเดอร์บันทึกของ OBS ไม่ได้: " + (err.message || err), true);
  }
  loadFileList();
});

TVA.obs.on("ReplayBufferStateChanged", refreshBufferStatus);
renderMarks();
})();
