"use strict";
/* ============================================================
   กราฟิก — ticker / lowerthird / on-screen countdown / ad-break.
   State lives on the server (server.js /api/state, /api/events)
   so overlay.html (OBS Browser Source) and every open control
   tab stay in sync in real time.
   ============================================================ */
/* NOTE: shell.js is a classic (non-module) script that already declares global
   bindings named log/toast/onGfxState — destructuring those same names here
   would throw "Identifier has already been declared" and silently kill this
   whole script. Go through the TVA namespace object instead. */
const TVA = window.TVA;

/* Serialised for the same reason as the scoreboard: these patches carry whole
   values (the full 10-row lowerthird array included), so two quick actions
   sent in parallel could be applied out of order and the older one win. */
let patchChain = Promise.resolve();

/* Coalesce bursty controls.
   Text fields and sliders fire per keystroke / per pixel of drag, and each
   patch carries the whole lowerthird rows array — base64 photos included —
   which the server then broadcasts in full to every device. Measured: typing
   one 20-character name pushed ~294 KB up and ~589 KB down *per client*,
   which is enough to lock up an iPad. Collapsing a burst into one trailing
   write removes that entirely; `build()` is called at send time so it always
   sends the latest value, never a stale snapshot. */
const _debounceTimers = Object.create(null);

function patchDebounced(key, build, ms = 300) {
  clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => {
    delete _debounceTimers[key];
    patchState(build());
  }, ms);
}

function patchState(partial) {
  patchChain = patchChain.then(async () => {
    try {
      await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial),
      });
    } catch (err) {
      TVA.toast("ส่งข้อมูลไปเซิร์ฟเวอร์ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
  return patchChain;
}

/* ---------------- countdown ---------------- */
const cdMin = document.getElementById("cdMin"), cdSec = document.getElementById("cdSec");
document.getElementById("cdStart").addEventListener("click", () => {
  const ms = ((Number(cdMin.value) || 0) * 60 + (Number(cdSec.value) || 0)) * 1000;
  if (ms <= 0) { TVA.toast("ตั้งเวลานับถอยหลังก่อน", true); return; }
  patchState({ countdown: { active: true, endsAt: Date.now() + ms, label: "" } });
  TVA.log("Started on-screen countdown");
});
document.getElementById("cdStop").addEventListener("click", () => {
  patchState({ countdown: { active: false, endsAt: null } });
  TVA.log("Stopped on-screen countdown");
});

/* ---------------- ticker ---------------- */
const tickerText = document.getElementById("tickerText");
const tickerSpeed = document.getElementById("tickerSpeed");
const tickerDot = document.getElementById("tickerDot");

const tickerLabelInput = document.getElementById("tickerLabelInput");
const tickerColorFrom = document.getElementById("tickerColorFrom");
const tickerColorTo = document.getElementById("tickerColorTo");

let _tickerFocused = false;
tickerText.addEventListener("focus", () => (_tickerFocused = true));
tickerText.addEventListener("blur", () => (_tickerFocused = false));
tickerText.addEventListener("input", () => patchDebounced("tkText", () => ({ ticker: { text: tickerText.value } })));
tickerSpeed.addEventListener("input", () => patchDebounced("tkSpeed", () => ({ ticker: { speed: Number(tickerSpeed.value) } })));

let _labelFocused = false;
tickerLabelInput.addEventListener("focus", () => (_labelFocused = true));
tickerLabelInput.addEventListener("blur", () => (_labelFocused = false));
tickerLabelInput.addEventListener("input", () => patchDebounced("tkLabel", () => ({ ticker: { label: tickerLabelInput.value } })));
tickerColorFrom.addEventListener("input", () => patchDebounced("tkFrom", () => ({ ticker: { colorFrom: tickerColorFrom.value } })));
tickerColorTo.addEventListener("input", () => patchDebounced("tkTo", () => ({ ticker: { colorTo: tickerColorTo.value } })));

document.getElementById("tickerStart").addEventListener("click", () => {
  if (!tickerText.value.trim()) { TVA.toast("พิมพ์ข้อความตัววิ่งก่อน", true); return; }
  patchState({ ticker: { active: true, text: tickerText.value, speed: Number(tickerSpeed.value) } });
  TVA.log("Ticker started");
});
document.getElementById("tickerStop").addEventListener("click", () => {
  patchState({ ticker: { active: false } });
  TVA.log("Ticker stopped");
});

/* ---------------- lowerthird ---------------- */
const lowerFont = document.getElementById("lowerFont");
const lowerScale = document.getElementById("lowerScale");
const lowerScaleVal = document.getElementById("lowerScaleVal");
const lowerGradFrom = document.getElementById("lowerGradFrom");
const lowerGradTo = document.getElementById("lowerGradTo");
const lowerNameColor = document.getElementById("lowerNameColor");
const lowerPosColor = document.getElementById("lowerPosColor");
const lowerRowsBody = document.getElementById("lowerRows");

let rowsState = Array.from({ length: 10 }, () => ({ name: "", position: "", photo: "", visible: false }));
let rowEls = []; // { tr, nameInput, posInput, photoBtn, showBtn, fileInput }

const lowerPosX = document.getElementById("lowerPosX");
const lowerPosVal = document.getElementById("lowerPosVal");
const lowerPrefix = document.getElementById("lowerPrefix");

lowerPosX.addEventListener("input", () => {
  lowerPosVal.textContent = lowerPosX.value;
  patchDebounced("ltPosX", () => ({ lowerthird: { posX: Number(lowerPosX.value) } }));
});
let _prefixFocused = false;
lowerPrefix.addEventListener("focus", () => (_prefixFocused = true));
lowerPrefix.addEventListener("blur", () => (_prefixFocused = false));
lowerPrefix.addEventListener("input", () => patchDebounced("ltPrefix", () => ({ lowerthird: { posPrefix: lowerPrefix.value } })));

const lowerAnim = document.getElementById("lowerAnim");
lowerAnim.addEventListener("change", () => {
  patchState({ lowerthird: { anim: lowerAnim.value } });
  TVA.log(`Lowerthird animation: ${lowerAnim.value}`);
});

/* Hide then re-show the currently visible row so the operator can watch both
   halves of the animation without touching what's on air more than briefly. */
document.getElementById("lowerPreviewAnim").addEventListener("click", async () => {
  const up = rowsState.map((r, i) => (r.visible ? i : -1)).filter((i) => i >= 0);
  if (!up.length) { TVA.toast("ยังไม่มีแถวไหนโชว์อยู่ — กด ▶ โชว์ ก่อน", true); return; }
  const hidden = rowsState.map((r) => ({ ...r, visible: false }));
  await patchState({ lowerthird: { rows: hidden } });
  setTimeout(() => {
    /* Everything that was up goes back up — the preview must not quietly turn
       a three-name panel into a one-name one. */
    const shown = rowsState.map((r, i) => ({ ...r, visible: up.includes(i) }));
    patchState({ lowerthird: { rows: shown } });
  }, 700);
});

document.getElementById("lowerHideAll").addEventListener("click", () => {
  rowsState = rowsState.map((r) => ({ ...r, visible: false }));
  applyRowsToDom(rowsState, false);
  patchState({ lowerthird: { rows: rowsState } });
  TVA.log("All lowerthirds off");
});

lowerFont.addEventListener("change", () => patchState({ lowerthird: { font: lowerFont.value } }));
lowerScale.addEventListener("input", () => {
  lowerScaleVal.textContent = lowerScale.value;
  patchDebounced("ltScale", () => ({ lowerthird: { scale: Number(lowerScale.value) } }));
});
lowerGradFrom.addEventListener("input", () => patchDebounced("ltFrom", () => ({ lowerthird: { gradientFrom: lowerGradFrom.value } })));
lowerGradTo.addEventListener("input", () => patchDebounced("ltTo", () => ({ lowerthird: { gradientTo: lowerGradTo.value } })));

/* one-click colour schemes */
document.querySelectorAll(".preset-swatch").forEach((sw) => {
  sw.addEventListener("click", () => {
    const [from, to] = sw.dataset.preset.split(",");
    lowerGradFrom.value = from;
    lowerGradTo.value = to;
    patchState({ lowerthird: { gradientFrom: from, gradientTo: to } });
    TVA.log(`Lowerthird colours: ${from} → ${to}`);
  });
});

/* show logo — one upload reused by every row that has no picture */
const defaultLogoBtn = document.getElementById("defaultLogoBtn");
const defaultLogoFile = document.getElementById("defaultLogoFile");
defaultLogoBtn.addEventListener("click", () => defaultLogoFile.click());
defaultLogoFile.addEventListener("change", async () => {
  const file = defaultLogoFile.files[0];
  if (!file) return;
  try {
    const data = await TVA.readImageScaled(file, 320);
    defaultLogoBtn.style.backgroundImage = `url(${data})`;
    defaultLogoBtn.textContent = "";
    patchState({ lowerthird: { defaultLogo: data } });
    TVA.log("Lowerthird show logo updated");
  } catch (err) {
    TVA.toast(err.message || String(err), true);
  }
});
document.getElementById("defaultLogoClear").addEventListener("click", () => {
  defaultLogoBtn.style.backgroundImage = "none";
  defaultLogoBtn.textContent = "🛡";
  patchState({ lowerthird: { defaultLogo: "" } });
  TVA.log("Lowerthird show logo cleared");
});
lowerNameColor.addEventListener("input", () => patchDebounced("ltNameCol", () => ({ lowerthird: { nameColor: lowerNameColor.value } })));
lowerPosColor.addEventListener("input", () => patchDebounced("ltPosCol", () => ({ lowerthird: { posColor: lowerPosColor.value } })));

document.getElementById("lowerClear").addEventListener("click", () => {
  rowsState = rowsState.map(() => ({ name: "", position: "", photo: "", visible: false }));
  applyRowsToDom(rowsState, true);
  patchState({ lowerthird: { rows: rowsState } });
  TVA.log("Lowerthird rows cleared");
});

function buildLowerRows() {
  lowerRowsBody.innerHTML = "";
  rowEls = rowsState.map((row, i) => {
    const tr = document.createElement("tr");

    const tdNo = document.createElement("td");
    tdNo.textContent = i + 1;

    const tdName = document.createElement("td");
    const nameInput = document.createElement("input");
    nameInput.type = "text"; nameInput.placeholder = "ชื่อ...";
    nameInput.addEventListener("input", () => { rowsState[i].name = nameInput.value; patchDebounced("rows", () => ({ lowerthird: { rows: rowsState } })); });
    tdName.appendChild(nameInput);

    const tdPos = document.createElement("td");
    const posInput = document.createElement("input");
    posInput.type = "text"; posInput.placeholder = "ตำแหน่ง...";
    posInput.addEventListener("input", () => { rowsState[i].position = posInput.value; patchDebounced("rows", () => ({ lowerthird: { rows: rowsState } })); });
    tdPos.appendChild(posInput);

    const tdPhoto = document.createElement("td");
    const fileInput = document.createElement("input");
    fileInput.type = "file"; fileInput.accept = "image/*"; fileInput.style.display = "none";
    const photoBtn = document.createElement("button");
    photoBtn.className = "lower-photo-btn"; photoBtn.textContent = "📷"; photoBtn.type = "button";
    photoBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        const data = await TVA.readImageScaled(file, 320);
        rowsState[i].photo = data;
        photoBtn.style.backgroundImage = `url(${data})`;
        photoBtn.textContent = "";
        patchState({ lowerthird: { rows: rowsState } });
      } catch (err) {
        TVA.toast(err.message || String(err), true);
      }
    });
    tdPhoto.appendChild(photoBtn);
    tdPhoto.appendChild(fileInput);

    const tdAction = document.createElement("td");
    const showBtn = document.createElement("button");
    showBtn.className = "lower-show-btn"; showBtn.type = "button";
    showBtn.addEventListener("click", () => {
      /* Rows are independent: an interview panel or a pair of hosts needs
         several names up at the same time, so showing one no longer takes the
         others down. */
      const willShow = !rowsState[i].visible;
      rowsState = rowsState.map((r, j) => (j === i ? { ...r, visible: willShow } : r));
      applyRowsToDom(rowsState, false);
      patchState({ lowerthird: { rows: rowsState } });
      TVA.log(willShow ? `Displaying lowerthird slot ${i + 1}` : `Hiding lowerthird slot ${i + 1}`);
    });
    tdAction.appendChild(showBtn);

    tr.appendChild(tdNo); tr.appendChild(tdName); tr.appendChild(tdPos); tr.appendChild(tdPhoto); tr.appendChild(tdAction);
    lowerRowsBody.appendChild(tr);
    return { tr, nameInput, posInput, photoBtn, showBtn, fileInput };
  });
}

function applyRowsToDom(rows, force) {
  rows.forEach((row, i) => {
    const r = rowEls[i];
    if (!r) return;
    if (force || document.activeElement !== r.nameInput) r.nameInput.value = row.name;
    if (force || document.activeElement !== r.posInput) r.posInput.value = row.position;
    if (row.photo) { r.photoBtn.style.backgroundImage = `url(${row.photo})`; r.photoBtn.textContent = ""; }
    else { r.photoBtn.style.backgroundImage = "none"; r.photoBtn.textContent = "📷"; }
    r.showBtn.textContent = row.visible ? "🔴 ซ่อน" : "▶ โชว์";
    r.showBtn.classList.toggle("visible", row.visible);
  });
}

/* ---------------- ad break (control inputs; the countdown box itself lives in shell.js) ---------------- */
const adMin = document.getElementById("adMin"), adSec = document.getElementById("adSec"), adLabel = document.getElementById("adLabel");
document.getElementById("adStart").addEventListener("click", () => {
  const ms = ((Number(adMin.value) || 0) * 60 + (Number(adSec.value) || 0)) * 1000;
  if (ms <= 0) { TVA.toast("ตั้งเวลาโฆษณาก่อน", true); return; }
  patchState({ adbreak: { active: true, endsAt: Date.now() + ms, label: adLabel.value } });
  TVA.log("Ad break countdown started");
});
document.getElementById("adStop").addEventListener("click", () => {
  patchState({ adbreak: { active: false, endsAt: null } });
  TVA.log("Ad break countdown stopped");
});

/* ---------------- hydrate from server + live updates ---------------- */
buildLowerRows();

fetch("/api/state").then((r) => r.json()).then(hydrate).catch(() => {});

function hydrate(s) {
  if (s.ticker) {
    if (!_tickerFocused) tickerText.value = s.ticker.text || "";
    if (!_labelFocused) tickerLabelInput.value = s.ticker.label || "";
    tickerColorFrom.value = s.ticker.colorFrom || "#b91c1c";
    tickerColorTo.value = s.ticker.colorTo || "#7c2d12";
    tickerSpeed.value = s.ticker.speed || 6;
    tickerDot.classList.toggle("on", !!s.ticker.active);
  }
  if (s.lowerthird) {
    const lt = s.lowerthird;
    lowerFont.value = lt.font || "Kanit";
    lowerScale.value = lt.scale || 0.9;
    lowerScaleVal.textContent = lt.scale || 0.9;
    lowerPosX.value = lt.posX == null ? 50 : lt.posX;
    lowerPosVal.textContent = lowerPosX.value;
    if (!_prefixFocused) lowerPrefix.value = lt.posPrefix == null ? "ตำแหน่ง:" : lt.posPrefix;
    lowerAnim.value = lt.anim || "slideup";
    lowerGradFrom.value = lt.gradientFrom || "#1d4ed8";
    lowerGradTo.value = lt.gradientTo || "#dc2626";
    if (lt.defaultLogo) {
      defaultLogoBtn.style.backgroundImage = `url(${lt.defaultLogo})`;
      defaultLogoBtn.textContent = "";
    } else {
      defaultLogoBtn.style.backgroundImage = "none";
      defaultLogoBtn.textContent = "🛡";
    }
    lowerNameColor.value = lt.nameColor || "#ffffff";
    lowerPosColor.value = lt.posColor || "#ffffff";
    if (Array.isArray(lt.rows) && lt.rows.length === rowsState.length) {
      rowsState = lt.rows.map((r) => ({ name: r.name || "", position: r.position || "", photo: r.photo || "", visible: !!r.visible }));
      applyRowsToDom(rowsState, false);
    }
  }
}

TVA.onGfxState((gfx) => hydrate(gfx));
