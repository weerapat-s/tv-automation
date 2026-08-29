"use strict";
/* ============================================================
   Soundboard — one-tap stings played through OBS so they reach
   the stream, not just the operator's headphones.

   Files come from the server's sounds/ folder; playback is a
   dedicated media source whose local_file is swapped and
   restarted, the same approach the replay player uses.

   IIFE-wrapped: shell.js declares its own top-level $/el/state
   in the same global scope.
   ============================================================ */
(function () {
const TVA = window.TVA;
const byId = (id) => document.getElementById(id);

const SOUND_SOURCE = "🔊 Soundboard";
const SOUND_SCENE_HINT = "the scene the sound source is added to";

const ui = {
  grid: byId("soundGrid"),
  refresh: byId("soundRefresh"),
  setup: byId("soundSetup"),
  stop: byId("soundStop"),
  status: byId("soundStatus"),
  dir: byId("soundDir"),
  vol: byId("soundVol"),
  volVal: byId("soundVolVal"),
};

let files = [];

/* ---------------- OBS source ----------------
   The sound must be audible to viewers, so the source is created with
   monitoring set to MONITOR_AND_OUTPUT — otherwise it would either only play
   in the operator's headphones or not be heard at all. */
async function ensureSource(announce) {
  try {
    const { inputs } = await TVA.obs.call("GetInputList");
    if (inputs.some((i) => i.inputName === SOUND_SOURCE)) {
      if (announce) TVA.toast(`มี source "${SOUND_SOURCE}" อยู่แล้ว`);
      return true;
    }

    /* Put it in the scene that is live now, so it is heard immediately;
       it is audio-only, so it doesn't matter visually which scene holds it. */
    const { currentProgramSceneName } = await TVA.obs.call("GetCurrentProgramScene");
    await TVA.obs.call("CreateInput", {
      sceneName: currentProgramSceneName,
      inputName: SOUND_SOURCE,
      inputKind: "ffmpeg_source",
      inputSettings: { is_local_file: true, local_file: "", looping: false },
      sceneItemEnabled: true,
    });
    await TVA.obs.call("SetInputAudioMonitorType", {
      inputName: SOUND_SOURCE,
      monitorType: "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT",
    }).catch(() => {});
    TVA.toast(`สร้าง "${SOUND_SOURCE}" ในฉาก ${currentProgramSceneName} แล้ว`);
    TVA.log(`Created ${SOUND_SOURCE}`);
    refreshStatus();          // the source exists now — don't leave the label saying otherwise
    return true;
  } catch (err) {
    TVA.toast("สร้าง source เสียงไม่สำเร็จ: " + (err.message || err), true);
    return false;
  }
}

ui.setup.addEventListener("click", () => ensureSource(true).then(refreshStatus));

async function refreshStatus() {
  try {
    const { inputs } = await TVA.obs.call("GetInputList");
    const exists = inputs.some((i) => i.inputName === SOUND_SOURCE);
    ui.status.textContent = exists
      ? `พร้อมเล่น (source: ${SOUND_SOURCE})`
      : `ยังไม่มี source "${SOUND_SOURCE}" — กด "สร้าง Source อัตโนมัติ"`;
    ui.status.classList.toggle("on", exists);
  } catch (_) {}
}

/* ---------------- files ---------------- */
async function loadSounds() {
  ui.grid.innerHTML = '<div class="empty-note">กำลังโหลด…</div>';
  try {
    const data = await (await fetch("/api/sounds")).json();
    files = data.files || [];
    ui.dir.textContent = data.dir ? `โฟลเดอร์เสียง: ${data.dir}` : "";
    renderGrid();
  } catch (err) {
    ui.grid.innerHTML = `<div class="empty-note">โหลดรายการเสียงไม่สำเร็จ: ${err.message || err}</div>`;
  }
}

function renderGrid() {
  if (!files.length) {
    ui.grid.innerHTML =
      '<div class="empty-note">ยังไม่มีไฟล์เสียง — วางไฟล์ .mp3 / .wav ไว้ในโฟลเดอร์ <code>sounds</code> แล้วกดรีเฟรช</div>';
    return;
  }
  ui.grid.innerHTML = "";
  for (const f of files) {
    const label = f.name.replace(/\.[^.]+$/, "");   // hide the extension on the button

    const btn = document.createElement("button");
    btn.className = "sound-btn";
    btn.innerHTML = `<span class="sound-ico">🔊</span><span class="sound-name">${label}</span>`;
    btn.addEventListener("click", () => playSound(f));

    const prev = document.createElement("button");
    prev.className = "sound-preview";
    prev.title = "ฟังในเครื่องนี้ (ไม่ออกอากาศ)";
    prev.textContent = "🎧";
    prev.addEventListener("click", (ev) => { ev.stopPropagation(); previewSound(f); });

    const wrap = document.createElement("div");
    wrap.className = "sound-cell";
    wrap.appendChild(btn);
    wrap.appendChild(prev);
    ui.grid.appendChild(wrap);
  }
}

/* ---------------- playback ---------------- */
async function playSound(file) {
  if (!(await ensureSource(false))) return;
  try {
    await TVA.obs.call("SetInputSettings", {
      inputName: SOUND_SOURCE,
      inputSettings: { is_local_file: true, local_file: file.path, looping: false },
      overlay: true,
    });
    await TVA.obs.call("TriggerMediaInputAction", {
      inputName: SOUND_SOURCE,
      mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
    });
    TVA.log(`Sound: ${file.name}`);
  } catch (err) {
    TVA.toast("เล่นเสียงไม่สำเร็จ: " + (err.message || err), true);
  }
}

ui.stop.addEventListener("click", async () => {
  try {
    await TVA.obs.call("TriggerMediaInputAction", {
      inputName: SOUND_SOURCE,
      mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP",
    });
    TVA.log("Sound stopped");
  } catch (_) {}
});

/* Volume slider maps 0-100% onto OBS's multiplier, so the operator can ride
   the level without leaving the panel. */
ui.vol.addEventListener("input", () => {
  ui.volVal.textContent = ui.vol.value + "%";
});
ui.vol.addEventListener("change", async () => {
  try {
    await TVA.obs.call("SetInputVolume", {
      inputName: SOUND_SOURCE,
      inputVolumeMul: Math.max(0, Math.min(1, Number(ui.vol.value) / 100)),
    });
    TVA.log(`Sound volume ${ui.vol.value}%`);
  } catch (_) {}
});

/* Local preview — plays only in this browser, never on air. */
let previewAudio = null;
function previewSound(file) {
  if (previewAudio) { previewAudio.pause(); previewAudio = null; }
  previewAudio = new Audio(`/api/sound-file?name=${encodeURIComponent(file.name)}`);
  previewAudio.play().catch(() => TVA.toast("ฟังตัวอย่างไม่ได้", true));
}

ui.refresh.addEventListener("click", loadSounds);

loadSounds();
TVA.onReady(refreshStatus);
})();
