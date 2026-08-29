"use strict";
/* ============================================================
   สกอร์บอร์ด (Sports scoreboard) — football/futsal, basketball,
   volleyball. Same architecture as the กราฟิก page: the server
   holds the authoritative state and overlay.html renders it, so
   the OBS Browser Source and every open control device agree.

   The match clock is deliberately NOT streamed tick-by-tick.
   State carries {valueMs, running, updatedAt, direction} and each
   device advances it locally — one message per start/stop instead
   of one per second.
   ============================================================ */
/* Wrapped in an IIFE on purpose: shell.js is a classic <script> and declares
   top-level bindings ($, el, state, obs, log, toast, …) in the same global
   scope. Re-declaring any of them here is a parse-time error that kills this
   whole file silently. An IIFE gives the page script its own scope, so it can
   never collide with the shell no matter what shell.js adds later. */
(function () {
const TVA = window.TVA;

const DEFAULTS = {
  visible: false,
  sport: "football",
  title: "",
  teamA: { name: "ทีม A", logo: "", color: "#dc2626" },
  teamB: { name: "ทีม B", logo: "", color: "#1e3a8a" },
  bgColor: "#4c1d95",
  accentColor: "#1e3a8a",
  textColor: "#facc15",
  scale: 1,
  posX: 50,
  penaltyScale: 2,
  showTime: true,
  showPenalty: false,
  showFouls: true,
  scoreA: 0, scoreB: 0,
  foulsA: 0, foulsB: 0,
  clock: { valueMs: 0, running: false, updatedAt: 0, direction: "up" },
  shotClock: { valueMs: 24000, running: false, updatedAt: 0 },
  penaltyA: [], penaltyB: [],
  volleyball: { currentSet: 1, serving: "A", sets: [] },
  robot: { matchNo: 1 },
  versus: { visible: false, subtitle: "" },
};

let sb = JSON.parse(JSON.stringify(DEFAULTS));

const $ = (id) => document.getElementById(id);

/* Patches carry absolute values (scoreA: 7), so they must reach the server in
   the order they were made. Firing them as independent requests let two quick
   taps land out of order and the older value win — an operator tapping +1
   twice could end up one point short. Chaining keeps one request in flight at
   a time, so the last press is always the last write. */
let patchChain = Promise.resolve();

/* Same reasoning as the graphics page: sliders fire continuously while being
   dragged and text fields fire per keystroke, and every patch is broadcast to
   every connected device. Button presses stay immediate — only these bursty
   controls are coalesced. */
const _debounceTimers = Object.create(null);

function patchDebounced(key, build, ms = 300) {
  clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => {
    delete _debounceTimers[key];
    patch(build());
  }, ms);
}

function patch(scoreboard) {
  patchChain = patchChain.then(async () => {
    try {
      await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scoreboard }),
      });
    } catch (err) {
      TVA.toast("ส่งข้อมูลไปเซิร์ฟเวอร์ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
  return patchChain;
}

/* ---------------- clock maths ---------------- */
function clockNow(c) {
  if (!c || !c.running) return c ? c.valueMs : 0;
  const delta = Date.now() - c.updatedAt;
  return c.direction === "down" ? Math.max(0, c.valueMs - delta) : c.valueMs + delta;
}
function shotNow(c) {
  if (!c || !c.running) return c ? c.valueMs : 0;
  return Math.max(0, c.valueMs - (Date.now() - c.updatedAt));
}
function fmtClock(ms) {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/* ---------------- element refs ---------------- */
const el = {
  nameA: $("nameA"), nameB: $("nameB"),
  colorA: $("colorA"), colorB: $("colorB"),
  logoBtnA: $("logoBtnA"), logoBtnB: $("logoBtnB"),
  logoFileA: $("logoFileA"), logoFileB: $("logoFileB"),
  title: $("sbTitleInput"),
  bgColor: $("bgColor"), accentColor: $("accentColor"), textColor: $("textColor"),
  scale: $("sbScale"), scaleVal: $("scaleVal"),
  posX: $("sbPosX"), posVal: $("posVal"),
  penaltyScale: $("penaltyScale"), penScaleVal: $("penScaleVal"),
  showTime: $("showTime"), showPenalty: $("showPenalty"), showFouls: $("showFouls"),
  clockDisplay: $("clockDisplay"), shotDisplay: $("shotDisplay"),
  setMin: $("setMin"), setSec: $("setSec"),
  scoreA: $("scoreADisplay"), scoreB: $("scoreBDisplay"),
  foulA: $("foulADisplay"), foulB: $("foulBDisplay"),
  penA: $("penADisplay"), penB: $("penBDisplay"),
  setNo: $("setNo"), setHistory: $("setHistory"),
  matchNo: $("matchNo"), retryA: $("retryADisplay"), retryB: $("retryBDisplay"),
};

/* Inputs the operator may be typing in — never overwrite those from a
   server push, or the text jumps around mid-edit on other devices. */
function editing(node) { return document.activeElement === node; }

/* ---------------- sport tab switching ---------------- */
function applySportVisibility() {
  document.querySelectorAll(".sport-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.sport === sb.sport);
  });
  document.querySelectorAll(".sport-only").forEach((node) => {
    const sports = (node.dataset.sport || "").split(/\s+/);
    node.classList.toggle("hidden", !sports.includes(sb.sport));
  });
}

document.querySelectorAll(".sport-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    sb.sport = tab.dataset.sport;
    applySportVisibility();
    patch({ sport: sb.sport });
    TVA.log(`Scoreboard sport: ${sb.sport}`);
  });
});

/* ---------------- team info ---------------- */
el.nameA.addEventListener("input", () => patchDebounced("nameA", () => ({ teamA: { name: el.nameA.value } })));
el.nameB.addEventListener("input", () => patchDebounced("nameB", () => ({ teamB: { name: el.nameB.value } })));
el.colorA.addEventListener("input", () => patchDebounced("colA", () => ({ teamA: { color: el.colorA.value } })));
el.colorB.addEventListener("input", () => patchDebounced("colB", () => ({ teamB: { color: el.colorB.value } })));

function wireLogo(fileInput, btn, teamKey) {
  btn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const data = await TVA.readImageScaled(file, 256);
      btn.style.backgroundImage = `url(${data})`;
      btn.textContent = "";
      patch({ [teamKey]: { logo: data } });
    } catch (err) {
      TVA.toast(err.message || String(err), true);
    }
  });
}
wireLogo(el.logoFileA, el.logoBtnA, "teamA");
wireLogo(el.logoFileB, el.logoBtnB, "teamB");

/* ---------------- display settings ---------------- */
el.title.addEventListener("input", () => patchDebounced("title", () => ({ title: el.title.value })));
el.bgColor.addEventListener("input", () => patchDebounced("bg", () => ({ bgColor: el.bgColor.value })));
el.accentColor.addEventListener("input", () => patchDebounced("accent", () => ({ accentColor: el.accentColor.value })));
el.textColor.addEventListener("input", () => patchDebounced("text", () => ({ textColor: el.textColor.value })));

el.scale.addEventListener("input", () => {
  el.scaleVal.textContent = Number(el.scale.value).toFixed(2);
  patchDebounced("scale", () => ({ scale: Number(el.scale.value) }));
});
el.posX.addEventListener("input", () => {
  el.posVal.textContent = el.posX.value;
  patchDebounced("posX", () => ({ posX: Number(el.posX.value) }));
});
el.penaltyScale.addEventListener("input", () => {
  el.penScaleVal.textContent = Number(el.penaltyScale.value).toFixed(2);
  patchDebounced("penScale", () => ({ penaltyScale: Number(el.penaltyScale.value) }));
});

el.showTime.addEventListener("change", () => patch({ showTime: el.showTime.checked }));
el.showPenalty.addEventListener("change", () => patch({ showPenalty: el.showPenalty.checked }));
el.showFouls.addEventListener("change", () => patch({ showFouls: el.showFouls.checked }));

$("sbShow").addEventListener("click", () => { patch({ visible: true }); TVA.log("Scoreboard shown"); });
$("sbHide").addEventListener("click", () => { patch({ visible: false }); TVA.log("Scoreboard hidden"); });
$("sbReset").addEventListener("click", () => {
  const fresh = JSON.parse(JSON.stringify(DEFAULTS));
  fresh.clock.updatedAt = Date.now();
  fresh.shotClock.updatedAt = Date.now();
  patch(fresh);
  TVA.log("Scoreboard reset to defaults");
});

/* ---------------- match clock ---------------- */
$("clockToggle").addEventListener("click", () => {
  const running = !sb.clock.running;
  patch({ clock: { valueMs: clockNow(sb.clock), running, updatedAt: Date.now(), direction: sb.clock.direction } });
  TVA.log(running ? "Match clock started" : "Match clock stopped");
});

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const preset = btn.dataset.preset;
    if (preset === "reset-up") {
      patch({ clock: { valueMs: 0, running: false, updatedAt: Date.now(), direction: "up" } });
      TVA.log("Match clock reset (count up)");
      return;
    }
    const [m, s] = preset.split(":").map(Number);
    patch({ clock: { valueMs: (m * 60 + s) * 1000, running: false, updatedAt: Date.now(), direction: "down" } });
    TVA.log(`Match clock set ${preset} (count down)`);
  });
});

function applyManualClock(direction) {
  const ms = ((Number(el.setMin.value) || 0) * 60 + (Number(el.setSec.value) || 0)) * 1000;
  patch({ clock: { valueMs: ms, running: false, updatedAt: Date.now(), direction } });
  TVA.log(`Match clock set ${fmtClock(ms)} (${direction === "down" ? "count down" : "count up"})`);
}
$("setCountUp").addEventListener("click", () => applyManualClock("up"));
$("setCountDown").addEventListener("click", () => applyManualClock("down"));

/* ---------------- shot clock (basketball) ---------------- */
$("shotToggle").addEventListener("click", () => {
  const running = !sb.shotClock.running;
  patch({ shotClock: { valueMs: shotNow(sb.shotClock), running, updatedAt: Date.now() } });
});
document.querySelectorAll(".shot-preset").forEach((btn) => {
  btn.addEventListener("click", () => {
    patch({ shotClock: { valueMs: Number(btn.dataset.shot) * 1000, running: false, updatedAt: Date.now() } });
  });
});

/* ---------------- score & fouls ---------------- */
document.querySelectorAll("[data-score]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [team, delta] = btn.dataset.score.split(":");
    const key = team === "A" ? "scoreA" : "scoreB";
    const next = Math.max(0, sb[key] + Number(delta));
    sb[key] = next;
    patch({ [key]: next });
    TVA.log(`Score ${team}: ${next}`);
  });
});

document.querySelectorAll("[data-foul]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [team, delta] = btn.dataset.foul.split(":");
    const key = team === "A" ? "foulsA" : "foulsB";
    const next = Math.max(0, sb[key] + Number(delta));
    sb[key] = next;
    patch({ [key]: next });
  });
});

/* ---------------- penalty shootout ---------------- */
document.querySelectorAll("[data-pen]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [team, result] = btn.dataset.pen.split(":");
    const key = team === "A" ? "penaltyA" : "penaltyB";
    const list = sb[key].concat(result);
    sb[key] = list;
    patch({ [key]: list, showPenalty: true });
    TVA.log(`Penalty ${team}: ${result}`);
  });
});
$("penClear").addEventListener("click", () => {
  sb.penaltyA = []; sb.penaltyB = [];
  patch({ penaltyA: [], penaltyB: [] });
  TVA.log("Penalty shootout cleared");
});

/* ---------------- versus card ---------------- */
const vsSubtitleInput = $("vsSubtitleInput");
vsSubtitleInput.addEventListener("input", () => patchDebounced("vsSub", () => ({ versus: { subtitle: vsSubtitleInput.value } })));

$("vsShow").addEventListener("click", () => {
  /* The score bar would sit on top of the full-frame card, so putting VS up
     takes the bar down. */
  patch({ versus: { visible: true }, visible: false });
  TVA.log("Versus card shown");
});
$("vsHide").addEventListener("click", () => {
  patch({ versus: { visible: false } });
  TVA.log("Versus card hidden");
});

/* ---------------- robot match ---------------- */
el.matchNo.addEventListener("input", () => {
  patchDebounced("matchNo", () => ({ robot: { matchNo: Math.max(1, Number(el.matchNo.value) || 1) } }));
});

/* Next match: bump the number and clear the previous result, since a robot
   round starts from zero rather than carrying the score forward. */
$("matchNext").addEventListener("click", () => {
  const next = Math.max(1, (sb.robot.matchNo || 1) + 1);
  sb.scoreA = 0; sb.scoreB = 0; sb.foulsA = 0; sb.foulsB = 0;
  patch({
    robot: { matchNo: next },
    scoreA: 0, scoreB: 0, foulsA: 0, foulsB: 0,
    clock: { valueMs: 0, running: false, updatedAt: Date.now(), direction: "up" },
  });
  TVA.log(`Robot match ${next} — score and retries reset`);
});

/* ---------------- volleyball ---------------- */
$("serveA").addEventListener("click", () => patch({ volleyball: { serving: "A" } }));
$("serveB").addEventListener("click", () => patch({ volleyball: { serving: "B" } }));
$("serveClear").addEventListener("click", () => patch({ volleyball: { serving: "" } }));

/* ---------------- clear everything ---------------- */
$("matchClear").addEventListener("click", () => {
  sb.scoreA = 0; sb.scoreB = 0; sb.foulsA = 0; sb.foulsB = 0;
  sb.penaltyA = []; sb.penaltyB = [];
  patch({
    scoreA: 0, scoreB: 0, foulsA: 0, foulsB: 0, penaltyA: [], penaltyB: [],
    clock: { valueMs: 0, running: false, updatedAt: Date.now(), direction: "up" },
    volleyball: { currentSet: 1, sets: [] },
  });
  TVA.log("Match data cleared");
});

/* ---------------- render ---------------- */
function penaltyText(list) {
  if (!list.length) return "—";
  return list.map((r) => (r === "goal" ? "⚽" : "✕")).join(" ");
}

function render() {
  if (!editing(el.nameA)) el.nameA.value = sb.teamA.name || "";
  if (!editing(el.nameB)) el.nameB.value = sb.teamB.name || "";
  if (!editing(el.title)) el.title.value = sb.title || "";
  el.colorA.value = sb.teamA.color || "#dc2626";
  el.colorB.value = sb.teamB.color || "#1e3a8a";
  el.bgColor.value = sb.bgColor;
  el.accentColor.value = sb.accentColor;
  el.textColor.value = sb.textColor;

  if (!editing(el.scale)) { el.scale.value = sb.scale; el.scaleVal.textContent = Number(sb.scale).toFixed(2); }
  if (!editing(el.posX)) { el.posX.value = sb.posX; el.posVal.textContent = sb.posX; }
  if (!editing(el.penaltyScale)) { el.penaltyScale.value = sb.penaltyScale; el.penScaleVal.textContent = Number(sb.penaltyScale).toFixed(2); }

  el.showTime.checked = !!sb.showTime;
  el.showPenalty.checked = !!sb.showPenalty;
  el.showFouls.checked = !!sb.showFouls;

  if (sb.teamA.logo) { el.logoBtnA.style.backgroundImage = `url(${sb.teamA.logo})`; el.logoBtnA.textContent = ""; }
  if (sb.teamB.logo) { el.logoBtnB.style.backgroundImage = `url(${sb.teamB.logo})`; el.logoBtnB.textContent = ""; }

  el.scoreA.textContent = sb.scoreA;
  el.scoreB.textContent = sb.scoreB;
  el.foulA.textContent = sb.foulsA;
  el.foulB.textContent = sb.foulsB;
  el.penA.textContent = penaltyText(sb.penaltyA);
  el.penB.textContent = penaltyText(sb.penaltyB);

  if (!editing(vsSubtitleInput)) vsSubtitleInput.value = sb.versus.subtitle || "";
  if (!editing(el.matchNo)) el.matchNo.value = sb.robot.matchNo || 1;
  el.retryA.textContent = sb.foulsA;   // same counters as fouls, shown as retries
  el.retryB.textContent = sb.foulsB;

  el.setNo.textContent = sb.volleyball.currentSet;
  document.querySelectorAll(".serve-btn").forEach((b) => {
    b.classList.toggle("serving", (b.id === "serveA" && sb.volleyball.serving === "A") || (b.id === "serveB" && sb.volleyball.serving === "B"));
  });
  el.setHistory.textContent = sb.volleyball.sets.length
    ? "เซ็ตที่ผ่านมา: " + sb.volleyball.sets.map((s, i) => `เซ็ต ${i + 1}: ${s.a}-${s.b}`).join("  ·  ")
    : "";

  applySportVisibility();
}

/* clock display ticks locally, independent of server pushes */
setInterval(() => {
  el.clockDisplay.textContent = fmtClock(clockNow(sb.clock));
  el.clockDisplay.classList.toggle("running", sb.clock.running);
  el.shotDisplay.textContent = Math.ceil(shotNow(sb.shotClock) / 1000);
  el.shotDisplay.classList.toggle("running", sb.shotClock.running);
}, 200);

function hydrate(state) {
  if (!state || !state.scoreboard) return;
  sb = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), state.scoreboard);
  render();
}

fetch("/api/state").then((r) => r.json()).then(hydrate).catch(() => {});
TVA.onGfxState(hydrate);
render();
})();
