"use strict";
/* ============================================================
   Overlay — transparent page meant to be added as an OBS Browser
   Source. Renders ticker / lowerthird / countdown driven purely
   by the server's live state (server.js /api/state, /api/events).
   No OBS WebSocket connection needed here — this page never talks
   to OBS directly, it's rendered BY OBS.
   ============================================================ */

const $ = (id) => document.getElementById(id);
const countdownEl = $("countdown");
const tickerEl = $("ticker"), tickerTrack = $("tickerTrack"), tickerLabel = $("tickerLabel");
const ltStack = $("ltStack"), ltRow = $("ltRow");

let state = null;
const _loadedFonts = new Set();

/* ---------------- show / hide with animation ----------------
   Each graphic needs the same dance: replay the entrance every time it is
   put up, and on close keep it on screen for the length of the exit before
   actually hiding it — it must keep its content during those few hundred
   ms, so it can't simply be blanked the moment the state says "off". */
/* Assigning a data-URI image costs real work even when the value is
   unchanged, and render() runs on every state push — so only touch these
   when the picture actually differs. */
function setImgSrc(img, src) {
  if (img.dataset.src === src) return;
  img.dataset.src = src;
  if (src) { img.src = src; img.classList.remove("empty"); }
  else { img.removeAttribute("src"); img.classList.add("empty"); }
}

function setBgImage(node, src) {
  if (node.dataset.src === src) return;
  node.dataset.src = src;
  node.style.backgroundImage = src ? `url(${src})` : "none";
}

function makeToggler(node, inClass, outClass, outMs) {
  let shown = false;
  let hideTimer = null;
  return {
    get shown() { return shown; },
    show(display = "flex") {
      clearTimeout(hideTimer);
      node.style.display = display;
      if (shown) return false;          // already up; don't restart the entrance
      shown = true;
      node.classList.remove(inClass, outClass);
      void node.offsetWidth;            // reflow, so the animation restarts
      node.classList.add(inClass);
      return true;                      // caller can treat this as "just appeared"
    },
    hide() {
      if (!shown) { node.style.display = "none"; return; }
      shown = false;
      node.classList.remove(inClass);
      void node.offsetWidth;
      node.classList.add(outClass);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { node.style.display = "none"; }, outMs);
    },
  };
}

function ensureGoogleFont(family) {
  if (!family || _loadedFonts.has(family)) return;
  _loadedFonts.add(family);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;700;800&display=swap`;
  document.head.appendChild(link);
}

const tickerToggle = makeToggler(tickerEl, "tk-play", "tk-out", 400);

function renderTicker() {
  const t = state.ticker || {};
  if (!t.active || !t.text) { tickerToggle.hide(); return; }
  ensureGoogleFont("Kanit");
  tickerToggle.show("flex");
  tickerEl.style.background = `linear-gradient(90deg, ${t.colorFrom || "#b91c1c"}, ${t.colorTo || "#7c2d12"})`;
  tickerLabel.textContent = t.label || "";
  tickerLabel.style.display = t.label ? "flex" : "none";
  tickerTrack.textContent = t.text;
  const duration = Math.max(2, 22 - (Number(t.speed) || 6));
  tickerTrack.style.animationDuration = `${duration}s`;
}

/* ---------------- lower third ----------------
   Several people can be named at once — an interview panel, both coaches, a
   pair of hosts — so this renders one plate per visible row instead of a
   single shared bar. Plates are kept alive between renders and keyed by row
   index: rebuilding one to change a colour would restart its entrance, and
   removing one has to wait for its exit to finish before the node goes.

   `_ltNodes` maps row index -> { node, key, name, pos, photo }. */
const LT_STYLES = { slideup: "lt-slideup", slideleft: "lt-slideleft", fade: "lt-fade", zoom: "lt-zoom" };
const LT_OUT_MS = 340;

const _ltNodes = new Map();

function ltStyleClass(lt) {
  return LT_STYLES[lt.anim] || LT_STYLES.slideup;
}

function buildPlate() {
  const plate = document.createElement("div");
  plate.className = "lt-plate";
  const photo = document.createElement("div");
  photo.className = "lt-photo";
  const text = document.createElement("div");
  text.className = "lt-text";
  const name = document.createElement("div");
  name.className = "lt-name";
  const pos = document.createElement("div");
  pos.className = "lt-pos";
  text.appendChild(name); text.appendChild(pos);
  plate.appendChild(photo); plate.appendChild(text);
  return { node: plate, photo, name, pos };
}

function paintPlate(entry, lt, row) {
  const from = lt.gradientFrom || "#1d4ed8";
  const to = lt.gradientTo || "#dc2626";
  entry.node.style.background = `linear-gradient(105deg, ${from} 0%, ${from} 22%, ${to} 88%)`;

  entry.name.textContent = row.name || "";
  entry.name.style.color = lt.nameColor || "#ffffff";

  const prefix = lt.posPrefix == null ? "ตำแหน่ง:" : lt.posPrefix;
  entry.pos.textContent = row.position ? (prefix ? `${prefix} ${row.position}` : row.position) : "";
  entry.pos.style.color = lt.posColor || "#ffffff";
  entry.pos.style.display = row.position ? "block" : "none";

  /* A row's own picture wins; otherwise fall back to the show's logo, so one
     upload covers every name instead of ten identical ones. */
  const logo = row.photo || lt.defaultLogo || "";
  setBgImage(entry.photo, logo);
  entry.photo.style.display = logo ? "block" : "none";
}

function playPlateAnimation(entry, direction, styleClass) {
  entry.node.classList.remove("lt-anim-in", "lt-anim-out",
    "lt-slideup", "lt-slideleft", "lt-fade", "lt-zoom");
  void entry.node.offsetWidth;                 // reflow, so the animation restarts
  entry.node.classList.add(direction === "in" ? "lt-anim-in" : "lt-anim-out", styleClass);
}

/* The row is centred in the frame and then shifted to wherever the operator
   put the lower third. With one plate that shift could never push anything out
   of frame; with three side by side it easily can, so the shift is clamped to
   keep the whole row on screen — the position control moves the group as far
   as it can rather than cutting the first name in half. */
function placeRow(posX, scale) {
  const frame = window.innerWidth;
  /* offsetWidth is the pre-transform layout width, so it doesn't feed the
     scale back into itself on the next render. */
  const halfScaled = (ltRow.offsetWidth * scale) / 2;
  const margin = frame * 0.02;
  const wanted = (posX / 100) * frame;
  const min = margin + halfScaled;
  const max = frame - margin - halfScaled;
  /* Wider than the frame: nothing to choose, keep it centred. */
  const centre = min > max ? frame / 2 : Math.min(Math.max(wanted, min), max);
  ltRow.style.transform = `translateX(${Math.round(centre - frame / 2)}px) scale(${scale})`;
}

function renderLowerthird() {
  const lt = state.lowerthird || {};
  const rows = lt.rows || [];
  ensureGoogleFont(lt.font);

  /* Placement and scale are show-wide, so the stack carries them and each
     plate is left free to animate its own transform. */
  const posX = lt.posX == null ? 50 : lt.posX;
  const scale = lt.scale || 0.7;
  ltStack.style.fontFamily = `"${lt.font || "Kanit"}", sans-serif`;

  const styleClass = ltStyleClass(lt);

  rows.forEach((row, i) => {
    const entry = _ltNodes.get(i);

    if (!row.visible) {
      if (entry && !entry.leaving) {
        entry.leaving = true;
        playPlateAnimation(entry, "out", styleClass);
        setTimeout(() => {
          /* Only pull the node if the row hasn't been put back up in the
             meantime — the operator can re-show it inside the exit. */
          if (_ltNodes.get(i) === entry && entry.leaving) {
            entry.node.remove();
            _ltNodes.delete(i);
          }
        }, LT_OUT_MS);
      }
      return;
    }

    if (!entry) {
      const fresh = buildPlate();
      paintPlate(fresh, lt, row);
      /* Row order decides stack order, so a plate inserted while another is
         already up lands in the right place rather than always at the end. */
      const after = [..._ltNodes.entries()]
        .filter(([j]) => j > i)
        .sort((a, b) => a[0] - b[0])[0];
      if (after) ltRow.insertBefore(fresh.node, after[1].node);
      else ltRow.appendChild(fresh.node);
      _ltNodes.set(i, fresh);
      playPlateAnimation(fresh, "in", styleClass);
      return;
    }

    if (entry.leaving) {
      entry.leaving = false;
      playPlateAnimation(entry, "in", styleClass);
    }
    paintPlate(entry, lt, row);
  });

  /* After the plates are in the DOM, not before — the clamp needs their real
     width. The second pass catches the width a web font changes once it
     finishes loading. */
  placeRow(posX, scale);
  requestAnimationFrame(() => placeRow(posX, scale));
  _lastPlacement = { posX, scale };
}

/* A Browser Source can be resized in OBS while the show is up, and the clamp
   is in pixels, so it has to be recomputed against the new frame. */
let _lastPlacement = { posX: 50, scale: 0.7 };
window.addEventListener("resize", () => placeRow(_lastPlacement.posX, _lastPlacement.scale));

function renderCountdownTick() {
  const c = (state && state.countdown) || {};
  if (!c.active || !c.endsAt) { countdownEl.style.display = "none"; return; }
  const remainMs = c.endsAt - Date.now();
  if (remainMs <= 0) { countdownEl.style.display = "none"; return; }
  countdownEl.style.display = "block";
  const secs = Math.ceil(remainMs / 1000);
  countdownEl.textContent = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
}
setInterval(renderCountdownTick, 250);

/* ---------------- scoreboard ---------------- */
const sbEl = $("scoreboard"), sbBar = $("sbBar"), sbTitle = $("sbTitle");
const sbFoulsA = $("sbFoulsA"), sbFoulsB = $("sbFoulsB");
const sbNameA = $("sbNameA"), sbNameB = $("sbNameB");
const sbLogoA = $("sbLogoA"), sbLogoB = $("sbLogoB");
const sbScoreA = $("sbScoreA"), sbScoreB = $("sbScoreB");
const sbTime = $("sbTime"), sbShot = $("sbShot"), sbClockCell = $("sbClockCell");
const sbServeA = $("sbServeA"), sbServeB = $("sbServeB");
const sbPenalty = $("sbPenalty");
const sbPenLabelA = $("sbPenLabelA"), sbPenLabelB = $("sbPenLabelB");
const sbPenDotsA = $("sbPenDotsA"), sbPenDotsB = $("sbPenDotsB");

/* Match clock is sent as {valueMs, running, updatedAt, direction} and advanced
   locally here, so it counts smoothly without a message per second. */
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

function renderPenaltyDots(container, list) {
  container.innerHTML = "";
  for (const r of list || []) {
    const dot = document.createElement("span");
    dot.className = "sb-pen-dot " + (r === "goal" ? "goal" : "miss");
    container.appendChild(dot);
  }
}

/* ---------------- emoji cam ---------------- */
const emojiEl = $("emojiCam"), emojiBig = $("emojiBig"), emojiCaptionText = $("emojiCaptionText");
const emojiToggle = makeToggler(emojiEl, "em-play", "em-out", 420);
let _emojiLastTrigger = 0;

function renderEmoji() {
  const e = state && state.emoji;
  if (!e || !e.visible) { emojiToggle.hide(); return; }
  ensureGoogleFont("Kanit");
  emojiToggle.show("flex");
  emojiBig.textContent = e.emoji || "😀";
  emojiCaptionText.textContent = e.caption || "";

  /* Re-pop the emoji when it's fired again with the same character —
     `triggerAt` changes even when the emoji doesn't. */
  if (e.triggerAt && e.triggerAt !== _emojiLastTrigger) {
    _emojiLastTrigger = e.triggerAt;
    emojiBig.style.animation = "none";
    void emojiBig.offsetWidth;
    emojiBig.style.animation = "";
  }
}

/* ---------------- kiss cam ---------------- */
const kcEl = $("kisscam"), kcTitle = $("kcTitle"), kcSub = $("kcSub"), kcHearts = $("kcHearts");
const kcToggle = makeToggler(kcEl, "kc-play", "kc-out", 460);
let _kcLastTrigger = 0;

/* Hearts are scattered fresh on each fire so two takes in a row don't drift up
   in the exact same pattern. */
const KC_HEARTS = ["❤️", "💕", "💖", "💞", "💘"];

function seedHearts() {
  kcHearts.innerHTML = "";
  for (let i = 0; i < 16; i++) {
    const h = document.createElement("span");
    h.textContent = KC_HEARTS[i % KC_HEARTS.length];
    h.style.left = `${Math.random() * 96}%`;
    h.style.fontSize = `${28 + Math.random() * 46}px`;
    h.style.animationDuration = `${5 + Math.random() * 5}s`;
    h.style.animationDelay = `${Math.random() * 5}s`;
    kcHearts.appendChild(h);
  }
}

function renderKisscam() {
  const k = state && state.kisscam;
  if (!k || !k.visible) { kcToggle.hide(); return; }
  ensureGoogleFont("Kanit");
  const justShown = kcToggle.show("block");
  kcEl.style.setProperty("--kc", k.color || "#ff2d78");
  kcTitle.textContent = k.title || "KISS CAM";
  kcSub.textContent = k.subtitle || "";
  kcSub.style.display = k.subtitle ? "block" : "none";
  /* Re-seed on a fresh show and on every re-fire, so the operator can send a
     new burst of hearts without taking the graphic down. */
  if (justShown || (k.triggerAt && k.triggerAt !== _kcLastTrigger)) {
    _kcLastTrigger = k.triggerAt || 0;
    seedHearts();
  }
}

/* ---------------- custom labels ---------------- */
const labelLayer = $("labelLayer");

const CL_ANCHORS = {
  "top-left":     { top: "40px", left: "40px" },
  "top-right":    { top: "40px", right: "40px" },
  "bottom-left":  { bottom: "40px", left: "40px" },
  "bottom-right": { bottom: "40px", right: "40px" },
  center:         { top: "50%", left: "50%", translate: true },
};

function buildLabel(l) {
  const wrap = document.createElement("div");
  wrap.className = "cl" + (l.visible ? "" : " hide");
  wrap.dataset.id = l.id;

  const anchor = CL_ANCHORS[l.position];
  let translate = "";
  if (l.position === "custom") {
    wrap.style.left = `${l.posX ?? 50}%`;
    wrap.style.top = `${l.posY ?? 50}%`;
    translate = "translate(-50%, -50%) ";
  } else if (anchor) {
    for (const [k, v] of Object.entries(anchor)) {
      if (k !== "translate") wrap.style[k] = v;
    }
    if (anchor.translate) translate = "translate(-50%, -50%) ";
  } else {
    wrap.style.bottom = "40px"; wrap.style.left = "40px";
  }
  /* The scale rides in the same transform as the centring offset — replacing
     transform outright would otherwise drop the centring. */
  const scale = (l.scale || 100) / 100;
  wrap.style.setProperty("--cl-t", `${translate}scale(${scale})`);

  const color = l.color || "#00e5ff";
  const font = l.font ? `"${l.font}", sans-serif` : "";
  if (font) wrap.style.fontFamily = font;

  if (l.template === "event") {
    const box = document.createElement("div");
    box.className = "cl-event";
    box.style.borderColor = color + "66";
    const t1 = document.createElement("div");
    t1.className = "t1"; t1.textContent = l.text1 || "";
    box.appendChild(t1);
    if (l.text2) {
      const t2 = document.createElement("div");
      t2.className = "t2"; t2.textContent = l.text2;
      t2.style.color = color; t2.style.borderColor = color + "4d";
      t2.style.background = color + "1a";
      box.appendChild(t2);
    }
    if (l.text3) {
      const t3 = document.createElement("div");
      t3.className = "t3"; t3.textContent = l.text3;
      box.appendChild(t3);
    }
    wrap.appendChild(box);
  } else {
    const host = document.createElement("div");
    host.className = "cl-host";
    const edge = document.createElement("div");
    edge.className = "edge";
    edge.style.background = `linear-gradient(160deg, ${color}, #000)`;
    const body = document.createElement("div");
    body.className = "body";
    const t1 = document.createElement("div");
    t1.className = "t1"; t1.textContent = l.text1 || "";
    body.appendChild(t1);
    if (l.text2 || l.text3) {
      const rest = document.createElement("div");
      rest.className = "rest";
      if (l.text2) {
        const t2 = document.createElement("div");
        t2.className = "t2"; t2.textContent = l.text2; t2.style.color = color;
        rest.appendChild(t2);
      }
      if (l.text3) {
        const t3 = document.createElement("div");
        t3.className = "t3"; t3.textContent = l.text3;
        rest.appendChild(t3);
      }
      body.appendChild(rest);
    }
    host.appendChild(edge); host.appendChild(body);
    wrap.appendChild(host);
  }
  return wrap;
}

/* Nodes are kept alive across renders and keyed by label id: rebuilding a
   plate just to flip its visibility would swap in a fresh element and the
   fade would never run. Only a content change rebuilds. */
const _labelNodes = new Map();   // id -> { node, key }

function labelContentKey(l) {
  const { visible, ...rest } = l;
  return JSON.stringify(rest);
}

function renderLabels() {
  const labels = (state && state.labels) || [];
  ensureGoogleFont("Kanit");

  const seen = new Set();
  labels.forEach((l) => {
    seen.add(l.id);
    const key = labelContentKey(l);
    let entry = _labelNodes.get(l.id);

    if (!entry || entry.key !== key) {
      const node = buildLabel(l);
      /* Start hidden so a newly built plate that is already on air fades in
         instead of popping. */
      node.classList.add("hide");
      if (entry) entry.node.remove();
      labelLayer.appendChild(node);
      entry = { node, key };
      _labelNodes.set(l.id, entry);
      /* Two frames: one for the browser to adopt the hidden state, one to
         start the transition from it. */
      requestAnimationFrame(() => requestAnimationFrame(() => {
        entry.node.classList.toggle("hide", !l.visible);
      }));
      return;
    }
    entry.node.classList.toggle("hide", !l.visible);
  });

  /* Deleted labels fade out before their node goes away. */
  for (const [id, entry] of _labelNodes) {
    if (seen.has(id)) continue;
    _labelNodes.delete(id);
    entry.node.classList.add("hide");
    setTimeout(() => entry.node.remove(), 700);
  }
}

/* ---------------- tournament bracket ---------------- */
const bracketEl = $("bracket"), brCanvas = $("brCanvas"), brTitle = $("brTitle");
const brChampionName = $("brChampionName"), brFinalBox = $("brFinalBox");
const bracketToggle = makeToggler(bracketEl, "br-play", "br-out", 420);

const BR_SLOTS = { qfE: "brQfE", qfF: "brQfF", qfG: "brQfG", qfH: "brQfH", sfI: "brSfI", sfJ: "brSfJ" };

/* The bracket is authored on a 1920x1080 canvas; scale it to whatever the
   OBS canvas actually is rather than re-tuning every coordinate. */
function fitBracket() {
  const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  brCanvas.style.transform = `scale(${s})`;
}
window.addEventListener("resize", fitBracket);

function teamRow(name, score, color, isLoser) {
  const row = document.createElement("div");
  row.className = `br-team ${color || "gray"}${isLoser ? " loser" : ""}`;
  const n = document.createElement("span");
  n.className = "br-name";
  n.textContent = name || "";
  const s = document.createElement("span");
  s.className = "br-score";
  s.textContent = score || 0;
  row.appendChild(n); row.appendChild(s);
  return row;
}

/* A tie only greys the losing side once someone is actually ahead — a 0-0
   tie that hasn't been played must not show one team as beaten. */
function renderTie(container, tie, withLabel) {
  container.innerHTML = "";
  if (!tie) return;
  const s1 = Number(tie.t1Score) || 0, s2 = Number(tie.t2Score) || 0;
  if (withLabel && tie.label) {
    const lab = document.createElement("div");
    lab.className = "br-tie-label";
    lab.textContent = tie.label;
    container.appendChild(lab);
  }
  container.appendChild(teamRow(tie.t1Name, s1, tie.t1Color, s1 < s2));
  container.appendChild(teamRow(tie.t2Name, s2, tie.t2Color, s2 < s1));
}

function renderBracket() {
  const t = state && state.tournament;
  if (!t || !t.visible) { bracketToggle.hide(); return; }

  ensureGoogleFont("Kanit");
  bracketToggle.show("flex");
  fitBracket();

  brTitle.innerHTML = String(t.title || "TOP 8 TOURNAMENT")
    .replace(/(\d+)/, "<b>$1</b>");

  const b = t.bracket || {};
  for (const [key, id] of Object.entries(BR_SLOTS)) {
    renderTie($(id), b[key], key.startsWith("sf"));
  }
  renderTie(brFinalBox, b.final, false);
  brChampionName.textContent = t.champion || "รอผู้ชนะเลิศ";
}

/* ---------------- versus card ---------------- */
const versusEl = $("versus"), vsBg = $("vsBg"), vsTitle = $("vsTitle"), vsSubtitle = $("vsSubtitle");
const vsLogoA = $("vsLogoA"), vsLogoB = $("vsLogoB");
const vsNameA = $("vsNameA"), vsNameB = $("vsNameB");
const vsLineA = $("vsLineA"), vsLineB = $("vsLineB");

const versusToggle = makeToggler(versusEl, "vs-play", "vs-out", 560);

function renderVersus() {
  const sb = state && state.scoreboard;
  const vs = sb && sb.versus;
  if (!sb || !vs || !vs.visible) { versusToggle.hide(); return; }

  ensureGoogleFont("Kanit");
  versusToggle.show("flex");

  /* Dark centre with each team's colour washing in from its own side. */
  const a = sb.teamA.color || "#dc2626";
  const b = sb.teamB.color || "#1e3a8a";
  vsBg.style.background =
    `radial-gradient(circle at 18% 50%, ${a}66 0%, transparent 42%),` +
    `radial-gradient(circle at 82% 50%, ${b}66 0%, transparent 42%),` +
    `linear-gradient(160deg, #0b0e14 0%, #16101a 55%, #05070c 100%)`;

  vsTitle.textContent = sb.title || "";
  vsTitle.style.display = sb.title ? "block" : "none";
  vsTitle.style.color = sb.textColor || "#ffffff";

  vsSubtitle.textContent = vs.subtitle || "";
  vsSubtitle.style.display = vs.subtitle ? "block" : "none";

  vsNameA.textContent = sb.teamA.name || "";
  vsNameB.textContent = sb.teamB.name || "";
  vsLineA.style.background = a;
  vsLineB.style.background = b;

  for (const [img, team] of [[vsLogoA, sb.teamA], [vsLogoB, sb.teamB]]) {
    if (team.logo) { img.src = team.logo; img.classList.remove("empty"); }
    else { img.classList.add("empty"); }
  }
}

/* Static parts — only redrawn when a new state arrives. */
const scoreboardToggle = makeToggler(sbEl, "sb-play", "sb-out", 420);
let _lastScoreA = null, _lastScoreB = null;

/* Flash a score cell. The class has to come off and the element be reflowed
   before it goes back on, or a second goal in quick succession wouldn't
   replay the animation. */
function bumpScore(cell) {
  cell.classList.remove("bump");
  void cell.offsetWidth;
  cell.classList.add("bump");
}

function renderScoreboard() {
  const sb = state && state.scoreboard;
  if (!sb || !sb.visible) {
    scoreboardToggle.hide();
    _lastScoreA = _lastScoreB = null;
    return;
  }

  ensureGoogleFont("Kanit");
  sbEl.style.left = `${sb.posX}%`;
  sbEl.style.setProperty("--sb-scale", String(sb.scale));
  sbEl.style.transform = `translateX(-50%) scale(${sb.scale})`;
  scoreboardToggle.show("flex");

  const gradient = `linear-gradient(135deg, ${sb.bgColor}, ${sb.accentColor})`;
  sbBar.style.background = gradient;
  sbTitle.style.background = sb.accentColor;
  sbTitle.style.color = sb.textColor;
  /* Robot rounds are numbered, and the number matters more than anything else
     on the title bar, so it rides along with the competition name. */
  const matchLabel = sb.sport === "robot" && sb.robot && sb.robot.matchNo
    ? `แมตช์ที่ ${sb.robot.matchNo}` : "";
  const titleText = [sb.title, matchLabel].filter(Boolean).join("  ·  ");
  sbTitle.textContent = titleText;
  sbTitle.style.display = titleText ? "block" : "none";

  sbNameA.textContent = sb.teamA.name || "";
  sbNameB.textContent = sb.teamB.name || "";
  sbNameA.style.color = sb.textColor;
  sbNameB.style.color = sb.textColor;
  sbTime.style.color = sb.textColor;

  for (const [img, team] of [[sbLogoA, sb.teamA], [sbLogoB, sb.teamB]]) {
    if (team.logo) { img.src = team.logo; img.classList.remove("empty"); }
    else { img.classList.add("empty"); }
  }

  /* Only bump on a real change, and never on the first render — otherwise the
     bar would flare every time any unrelated setting is touched. */
  if (_lastScoreA !== null && sb.scoreA !== _lastScoreA) bumpScore(sbScoreA);
  if (_lastScoreB !== null && sb.scoreB !== _lastScoreB) bumpScore(sbScoreB);
  _lastScoreA = sb.scoreA;
  _lastScoreB = sb.scoreB;

  sbScoreA.textContent = sb.scoreA;
  sbScoreB.textContent = sb.scoreB;

  /* The same pair of counters is fouls in a ball game and retries in a robot
     match — only the caption changes. */
  const counterLabel = sb.sport === "robot" ? "RETRY" : "FOULS";
  sbFoulsA.style.display = sb.showFouls && sb.sport !== "volleyball" ? "flex" : "none";
  sbFoulsB.style.display = sb.showFouls && sb.sport !== "volleyball" ? "flex" : "none";
  sbFoulsA.style.background = sb.teamA.color;
  sbFoulsB.style.background = sb.teamB.color;
  sbFoulsA.querySelector("span").textContent = counterLabel;
  sbFoulsB.querySelector("span").textContent = counterLabel;
  sbFoulsA.querySelector("b").textContent = sb.foulsA;
  sbFoulsB.querySelector("b").textContent = sb.foulsB;

  sbClockCell.style.display = sb.showTime && sb.sport !== "volleyball" ? "flex" : "none";
  sbShot.classList.toggle("hidden-cell", sb.sport !== "basketball");

  const serving = sb.sport === "volleyball" ? sb.volleyball.serving : "";
  sbServeA.classList.toggle("hidden-cell", serving !== "A");
  sbServeB.classList.toggle("hidden-cell", serving !== "B");

  const showPen = sb.showPenalty && sb.sport === "football";
  sbPenalty.style.display = showPen ? "flex" : "none";
  if (showPen) {
    sbPenalty.style.background = gradient;
    sbPenalty.style.transform = `scale(${sb.penaltyScale / 2})`;
    sbPenLabelA.textContent = sb.teamA.name || "ทีม A";
    sbPenLabelB.textContent = sb.teamB.name || "ทีม B";
    renderPenaltyDots(sbPenDotsA, sb.penaltyA);
    renderPenaltyDots(sbPenDotsB, sb.penaltyB);
  }
}

/* Ticking parts — cheap, run on their own interval. */
function renderScoreboardTick() {
  const sb = state && state.scoreboard;
  if (!sb || !sb.visible) return;
  sbTime.textContent = fmtClock(clockNow(sb.clock));
  if (sb.sport === "basketball") sbShot.textContent = Math.ceil(shotNow(sb.shotClock) / 1000);
}
setInterval(renderScoreboardTick, 200);

function render(newState) {
  state = newState;
  renderTicker();
  renderLowerthird();
  renderCountdownTick();
  renderVersus();
  renderScoreboard();
  renderScoreboardTick();
  renderEmoji();
  renderKisscam();
  renderLabels();
}

/* The server sends the whole state once ("f"), then only the patch it merged
   ("p") — see server.js. Merging locally keeps the wire quiet enough for a
   tablet to stay responsive while someone types. */
function mergeState(target, patch) {
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val && typeof val === "object" && !Array.isArray(val) &&
        target[key] && typeof target[key] === "object" && !Array.isArray(target[key])) {
      mergeState(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}

function connect() {
  const es = new EventSource("/api/events");
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.t === "f" || !state) render(msg.s || msg);
      else render(mergeState(state, msg.s || {}));
    } catch (_) {}
  };
  es.onerror = () => { /* EventSource auto-reconnects */ };
}
connect();
