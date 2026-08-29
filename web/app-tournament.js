"use strict";
/* ============================================================
   ทัวร์นาเมนต์ — knockout bracket + group-stage schedule.
   Ported from the user's robot-tournament app, but driven by this
   project's own server state instead of Firestore, so it keeps
   working when the internet doesn't.

   IIFE-wrapped: shell.js owns $/el/state in the same global scope.
   ============================================================ */
(function () {
const TVA = window.TVA;
const byId = (id) => document.getElementById(id);

/* Which tie feeds which — used by "advance winners". */
const TIE_ORDER = ["qfE", "qfF", "qfG", "qfH", "sfI", "sfJ", "final"];
const FEEDS = {
  qfE: ["sfI", "t1"], qfG: ["sfI", "t2"],
  qfF: ["sfJ", "t1"], qfH: ["sfJ", "t2"],
  sfI: ["final", "t1"], sfJ: ["final", "t2"],
};

let tour = null;                 // last state from the server
let editors = {};                // tieId -> input refs

const ui = {
  title: byId("brTitleInput"),
  champion: byId("brChampionInput"),
  tieBox: byId("tieEditors"),
  schedRows: byId("schedRows"),
};

/* Serialised, like every other control page: these patches carry whole
   objects, so overlapping writes could apply out of order. */
let chain = Promise.resolve();
function patch(tournament) {
  chain = chain.then(() =>
    fetch("/api/state", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tournament }),
    }).catch(() => TVA.toast("ส่งข้อมูลไม่สำเร็จ", true)));
  return chain;
}

const debounce = (() => {
  const timers = Object.create(null);
  return (key, fn, ms = 300) => {
    clearTimeout(timers[key]);
    timers[key] = setTimeout(fn, ms);
  };
})();

function editing(node) { return document.activeElement === node; }

/* ---------------- knockout ties ---------------- */
function buildTieEditors() {
  ui.tieBox.innerHTML = "";
  editors = {};
  for (const id of TIE_ORDER) {
    const wrap = document.createElement("div");
    wrap.className = "gfx-row tie-row";

    const label = document.createElement("span");
    label.className = "tie-label";

    const n1 = document.createElement("input");
    n1.type = "text"; n1.className = "gfx-text"; n1.placeholder = "ทีมแดง";
    const s1 = document.createElement("input");
    s1.type = "number"; s1.min = 0; s1.className = "gfx-num";

    const vs = document.createElement("span");
    vs.className = "tie-vs"; vs.textContent = "vs";

    const n2 = document.createElement("input");
    n2.type = "text"; n2.className = "gfx-text"; n2.placeholder = "ทีมน้ำเงิน";
    const s2 = document.createElement("input");
    s2.type = "number"; s2.min = 0; s2.className = "gfx-num";

    const push = () => debounce("tie-" + id, () => {
      patch({ bracket: { [id]: {
        t1Name: n1.value, t1Score: Number(s1.value) || 0,
        t2Name: n2.value, t2Score: Number(s2.value) || 0,
      } } });
    });
    [n1, s1, n2, s2].forEach((i) => i.addEventListener("input", push));

    wrap.append(label, n1, s1, vs, n2, s2);
    ui.tieBox.appendChild(wrap);
    editors[id] = { label, n1, s1, n2, s2 };
  }
}

/* Copy each winner into the slot it feeds. Ties with no scores yet are left
   alone — otherwise an unplayed 0-0 would "advance" an arbitrary side. */
byId("brAdvance").addEventListener("click", async () => {
  /* Scores typed a moment ago are still sitting in the debounce window, so
     the local copy can be behind. Flush pending writes, then read the server
     back — otherwise pressing Advance straight after typing sees stale
     scores and reports nothing decided. */
  Object.keys(editors).forEach((id) => {
    const e = editors[id];
    patch({ bracket: { [id]: {
      t1Name: e.n1.value, t1Score: Number(e.s1.value) || 0,
      t2Name: e.n2.value, t2Score: Number(e.s2.value) || 0,
    } } });
  });
  await chain;

  let b;
  try {
    const s = await (await fetch("/api/state")).json();
    b = (s.tournament && s.tournament.bracket) || {};
  } catch (_) {
    b = (tour && tour.bracket) || {};
  }
  const updates = {};
  let moved = 0;
  for (const [from, [to, slot]] of Object.entries(FEEDS)) {
    const tie = b[from];
    if (!tie) continue;
    const a = Number(tie.t1Score) || 0, c = Number(tie.t2Score) || 0;
    if (a === c) continue;                       // undecided
    const winner = a > c ? tie.t1Name : tie.t2Name;
    if (!winner) continue;
    updates[to] = Object.assign(updates[to] || {}, { [`${slot}Name`]: winner });
    moved++;
  }
  const fin = b.final;
  if (fin) {
    const a = Number(fin.t1Score) || 0, c = Number(fin.t2Score) || 0;
    if (a !== c) {
      const champ = a > c ? fin.t1Name : fin.t2Name;
      if (champ) patch({ champion: champ });
    }
  }
  if (!moved) { TVA.toast("ยังไม่มีคู่ไหนตัดสินได้ (คะแนนยังเท่ากันหรือยังไม่ได้กรอกชื่อ)", true); return; }
  patch({ bracket: updates });
  TVA.toast(`เลื่อนผู้ชนะขึ้นรอบถัดไปแล้ว ${moved} คู่`);
  TVA.log(`Bracket: advanced ${moved} winner(s)`);
});

byId("brClear").addEventListener("click", () => {
  const cleared = {};
  for (const id of TIE_ORDER) cleared[id] = { t1Score: 0, t2Score: 0 };
  patch({ bracket: cleared, champion: "" });
  TVA.log("Bracket scores cleared");
});

byId("brShow").addEventListener("click", () => { patch({ visible: true }); TVA.log("Bracket shown"); });
byId("brHide").addEventListener("click", () => { patch({ visible: false }); TVA.log("Bracket hidden"); });

ui.title.addEventListener("input", () => debounce("title", () => patch({ title: ui.title.value })));
ui.champion.addEventListener("input", () => debounce("champ", () => patch({ champion: ui.champion.value })));

/* ---------------- group-stage schedule ---------------- */
function renderSchedule() {
  const matches = (tour && tour.matches) || [];
  ui.schedRows.innerHTML = "";
  if (!matches.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="6" class="empty-note">ยังไม่มีแมตช์ — กด "+ เพิ่มแมตช์" หรือ "โหลดตัวอย่าง"</td>';
    ui.schedRows.appendChild(tr);
    return;
  }

  matches.forEach((m, i) => {
    const tr = document.createElement("tr");
    if (m.done) tr.classList.add("match-done");

    const fields = {};
    const mk = (val, cls, key, type) => {
      const td = document.createElement("td");
      const inp = document.createElement("input");
      inp.type = type || "text"; inp.className = cls; inp.value = val ?? "";
      if (type === "number") inp.min = 0;
      inp.addEventListener("input", () => debounce(`m${i}${key}`, () => {
        const next = ((tour && tour.matches) || []).slice();
        next[i] = Object.assign({}, next[i], { [key]: type === "number" ? Number(inp.value) || 0 : inp.value });
        patch({ matches: next });
      }));
      fields[key] = inp;
      td.appendChild(inp);
      return td;
    };

    tr.appendChild(mk(m.time, "gfx-text", "time"));
    tr.appendChild(mk(m.red, "gfx-text", "red"));
    tr.appendChild(mk(m.redScore, "gfx-num", "redScore", "number"));
    tr.appendChild(mk(m.blue, "gfx-text", "blue"));
    tr.appendChild(mk(m.blueScore, "gfx-num", "blueScore", "number"));

    const act = document.createElement("td");

    const send = document.createElement("button");
    send.className = "btn-go"; send.textContent = "→ สกอร์บอร์ด";
    send.title = "โหลดคู่นี้เข้าสกอร์บอร์ด";
    /* Read the inputs now rather than the object captured when the row was
       drawn: an edit made moments ago may still be inside the debounce
       window, and the table isn't redrawn while a field has focus — so the
       captured copy can be stale and would send the previous fixture. */
    send.addEventListener("click", () => sendToScoreboard({
      red: fields.red.value,
      blue: fields.blue.value,
      redScore: Number(fields.redScore.value) || 0,
      blueScore: Number(fields.blueScore.value) || 0,
    }));

    const done = document.createElement("button");
    done.className = m.done ? "btn-ghost" : "btn-blue";
    done.textContent = m.done ? "↺" : "✓";
    done.title = m.done ? "ยกเลิกจบแมตช์" : "ทำเครื่องหมายว่าจบแล้ว";
    done.style.marginLeft = "6px";
    done.addEventListener("click", () => {
      const next = ((tour && tour.matches) || []).slice();
      next[i] = Object.assign({}, next[i], { done: !next[i].done });
      patch({ matches: next });
    });

    const del = document.createElement("button");
    del.className = "btn-stop"; del.textContent = "🗑"; del.style.marginLeft = "6px";
    del.addEventListener("click", () => {
      const next = ((tour && tour.matches) || []).slice();
      next.splice(i, 1);
      patch({ matches: next });
    });

    act.append(send, done, del);
    tr.appendChild(act);
    ui.schedRows.appendChild(tr);
  });
}

/* Push a fixture into the scoreboard the sports page already drives, so the
   operator doesn't retype names that are already in the schedule. */
function sendToScoreboard(m) {
  fetch("/api/state", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scoreboard: {
      sport: "robot",
      teamA: { name: m.red || "", color: "#dc2626" },
      teamB: { name: m.blue || "", color: "#1e3a8a" },
      scoreA: Number(m.redScore) || 0,
      scoreB: Number(m.blueScore) || 0,
      foulsA: 0, foulsB: 0,
    } }),
  }).then(() => {
    TVA.toast(`ส่ง ${m.red || "?"} vs ${m.blue || "?"} เข้าสกอร์บอร์ดแล้ว`);
    TVA.log(`Loaded match into scoreboard: ${m.red} vs ${m.blue}`);
  }).catch(() => TVA.toast("ส่งเข้าสกอร์บอร์ดไม่สำเร็จ", true));
}

byId("schedAdd").addEventListener("click", () => {
  const next = ((tour && tour.matches) || []).concat({
    time: "", red: "", blue: "", redScore: 0, blueScore: 0, done: false,
  });
  patch({ matches: next });
});

byId("schedSeed").addEventListener("click", () => {
  if (((tour && tour.matches) || []).length &&
      !confirm("ตารางเดิมจะถูกแทนที่ทั้งหมด ต่อไหม?")) return;
  const seed = [];
  let h = 10, mm = 0;
  for (let i = 1; i <= 8; i++) {
    seed.push({
      time: `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
      red: `ทีม ${i}A`, blue: `ทีม ${i}B`,
      redScore: 0, blueScore: 0, done: false,
    });
    mm += 5; if (mm >= 60) { mm -= 60; h++; }
  }
  patch({ matches: seed });
  TVA.log("Seeded example schedule");
});

/* ---------------- hydrate ---------------- */
function hydrate(s) {
  if (!s || !s.tournament) return;
  tour = s.tournament;

  if (!editing(ui.title)) ui.title.value = tour.title || "";
  if (!editing(ui.champion)) ui.champion.value = tour.champion || "";

  const b = tour.bracket || {};
  for (const id of TIE_ORDER) {
    const e = editors[id]; const tie = b[id];
    if (!e || !tie) continue;
    e.label.textContent = tie.label || id;
    if (!editing(e.n1)) e.n1.value = tie.t1Name || "";
    if (!editing(e.s1)) e.s1.value = Number(tie.t1Score) || 0;
    if (!editing(e.n2)) e.n2.value = tie.t2Name || "";
    if (!editing(e.s2)) e.s2.value = Number(tie.t2Score) || 0;
  }

  /* Don't rebuild the table while a field is focused — it would blow away
     the caret mid-typing on this device. */
  if (!ui.schedRows.contains(document.activeElement)) renderSchedule();
}

buildTieEditors();
fetch("/api/state").then((r) => r.json()).then(hydrate).catch(() => {});
TVA.onGfxState(hydrate);
})();
