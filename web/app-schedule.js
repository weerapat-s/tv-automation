"use strict";
/* ============================================================
   ผังรายการ (Rundown) — ordered list of segments (time + title),
   each optionally linked to a real OBS scene with a one-click cut.
   Stored locally per device (localStorage) — this is an operator's
   run sheet, not something the overlay/other devices need synced.
   ============================================================ */
const TVA = window.TVA;

const RUNDOWN_KEY = "tvauto.rundown";
const rowsBody = document.getElementById("rundownRows");
const btnAddRow = document.getElementById("btnAddRow");

function loadRundown() {
  try {
    const raw = localStorage.getItem(RUNDOWN_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return Array.from({ length: 6 }, () => ({ time: "", title: "", scene: "" }));
}
function saveRundown() {
  try { localStorage.setItem(RUNDOWN_KEY, JSON.stringify(rundown)); } catch (_) {}
}

let rundown = loadRundown();
let rowEls = []; // { timeInput, titleInput, sceneSelect, cutBtn }

function populateSceneOptions(select, current) {
  const scenes = TVA.state.sceneList || [];
  select.innerHTML = '<option value="">— ไม่ผูกฉาก —</option>' +
    scenes.map((name) => `<option value="${name}">${name}</option>`).join("");
  select.value = scenes.includes(current) ? current : "";
}

function buildRows() {
  rowsBody.innerHTML = "";
  rowEls = rundown.map((row, i) => {
    const tr = document.createElement("tr");

    const tdTime = document.createElement("td");
    const timeInput = document.createElement("input");
    timeInput.type = "text"; timeInput.placeholder = "08:00"; timeInput.value = row.time;
    timeInput.style.width = "80px";
    timeInput.addEventListener("input", () => { rundown[i].time = timeInput.value; saveRundown(); });
    tdTime.appendChild(timeInput);

    const tdTitle = document.createElement("td");
    const titleInput = document.createElement("input");
    titleInput.type = "text"; titleInput.placeholder = "ชื่อช่วงรายการ..."; titleInput.value = row.title;
    titleInput.addEventListener("input", () => { rundown[i].title = titleInput.value; saveRundown(); });
    tdTitle.appendChild(titleInput);

    const tdScene = document.createElement("td");
    const sceneSelect = document.createElement("select");
    populateSceneOptions(sceneSelect, row.scene);
    sceneSelect.addEventListener("change", () => { rundown[i].scene = sceneSelect.value; saveRundown(); });
    tdScene.appendChild(sceneSelect);

    const tdAction = document.createElement("td");
    const cutBtn = document.createElement("button");
    cutBtn.className = "btn-go"; cutBtn.type = "button"; cutBtn.textContent = "▶ ตัด";
    cutBtn.addEventListener("click", () => cutToRow(i));
    const delBtn = document.createElement("button");
    delBtn.className = "btn-stop"; delBtn.type = "button"; delBtn.textContent = "🗑";
    delBtn.style.marginLeft = "6px";
    delBtn.addEventListener("click", () => removeRow(i));
    tdAction.appendChild(cutBtn);
    tdAction.appendChild(delBtn);

    tr.appendChild(tdTime); tr.appendChild(tdTitle); tr.appendChild(tdScene); tr.appendChild(tdAction);
    rowsBody.appendChild(tr);
    return { timeInput, titleInput, sceneSelect, cutBtn };
  });
}

async function cutToRow(i) {
  const sceneName = rundown[i].scene;
  if (!sceneName) { TVA.toast("แถวนี้ยังไม่ได้ผูกฉาก", true); return; }
  try {
    await TVA.obs.call("SetCurrentProgramScene", { sceneName });
    TVA.log(`Rundown cue: "${rundown[i].title || "(no title)"}" → ${sceneName}`);
  } catch (err) {
    TVA.toast(`ตัดฉากไม่สำเร็จ: ${err.message || err}`, true);
  }
}

function removeRow(i) {
  rundown.splice(i, 1);
  saveRundown();
  buildRows();
}

btnAddRow.addEventListener("click", () => {
  rundown.push({ time: "", title: "", scene: "" });
  saveRundown();
  buildRows();
});

buildRows();
TVA.onReady(() => { rowEls.forEach((r, i) => populateSceneOptions(r.sceneSelect, rundown[i].scene)); });
