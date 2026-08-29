"use strict";
/* ============================================================
   ป้าย & อิโมจิ — two graphics that live outside the lower-third
   pipeline:

   • Emoji Cam  : one giant emoji plus a prompt, fired at the crowd
                  when the camera pans onto them.
   • Custom Labels : free-standing text plates the operator drops
                  anywhere on frame, each shown/hidden on its own.

   IIFE-wrapped: shell.js declares its own top-level $/el/state in
   the same global scope.
   ============================================================ */
(function () {
const TVA = window.TVA;
const byId = (id) => document.getElementById(id);

const ui = {
  emojiGrid: byId("emojiGrid"),
  emojiCaption: byId("emojiCaption"),
  emojiPreview: byId("emojiPreview"),
  emojiStatus: byId("emojiStatus"),
  emojiFire: byId("emojiFire"),
  emojiHide: byId("emojiHide"),
  labelList: byId("labelList"),
  labelAdd: byId("labelAdd"),
  labelHideAll: byId("labelHideAll"),
};

const EMOJIS = [
  "😀","😂","😍","😎","🤩","🥳","😱","😭","🤔","😴",
  "🔥","👏","❤️","💪","🎉","👍","🙏","🏆","🤯","🫶",
];

const TEMPLATES = {
  host:  { label: "พิธีกร / แขกรับเชิญ", t1: "ชื่อ", t2: "ตำแหน่ง", t3: "หมายเหตุ" },
  event: { label: "หัวข้อรายการ",        t1: "หัวข้อ", t2: "ป้ายรอง", t3: "บรรทัดล่าง" },
};

const POSITIONS = [
  ["bottom-left", "ล่างซ้าย"],
  ["bottom-right", "ล่างขวา"],
  ["top-left", "บนซ้าย"],
  ["top-right", "บนขวา"],
  ["center", "กลางจอ"],
  ["custom", "กำหนดเอง (%)"],
];

/* Same ordering guarantee as the scoreboard: every patch carries absolute
   values, so two quick taps must not race each other to the server. */
let patchChain = Promise.resolve();
const _debounceTimers = Object.create(null);

function post(body) {
  patchChain = patchChain.then(async () => {
    try {
      await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      TVA.toast("ส่งข้อมูลไปเซิร์ฟเวอร์ไม่สำเร็จ: " + (err.message || err), true);
    }
  });
  return patchChain;
}

function postDebounced(key, build, ms = 300) {
  clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => {
    delete _debounceTimers[key];
    post(build());
  }, ms);
}

/* ---------------- emoji cam ---------------- */
let emoji = { visible: false, emoji: "😀", caption: "", triggerAt: 0 };

function patchEmoji(part) {
  Object.assign(emoji, part);
  renderEmojiUi();
  return post({ emoji: part });
}

function renderEmojiUi() {
  ui.emojiPreview.textContent = emoji.emoji || "😀";
  ui.emojiStatus.textContent = emoji.visible ? "กำลังออกอากาศ" : "ปิดอยู่";
  ui.emojiStatus.classList.toggle("live", !!emoji.visible);
  if (document.activeElement !== ui.emojiCaption) ui.emojiCaption.value = emoji.caption || "";
  [...ui.emojiGrid.children].forEach((b) => {
    b.classList.toggle("sel", b.textContent === emoji.emoji);
  });
}

EMOJIS.forEach((e) => {
  const b = document.createElement("button");
  b.className = "emoji-btn";
  b.textContent = e;
  /* Picking a new face while the graphic is already up should swap it live and
     replay the pop, not force an off/on cycle. */
  b.addEventListener("click", () =>
    patchEmoji(emoji.visible ? { emoji: e, triggerAt: Date.now() } : { emoji: e }));
  ui.emojiGrid.appendChild(b);
});

ui.emojiCaption.addEventListener("input", () =>
  postDebounced("cap", () => {
    emoji.caption = ui.emojiCaption.value;
    return { emoji: { caption: emoji.caption } };
  }));

ui.emojiFire.addEventListener("click", () => {
  patchEmoji({ visible: true, caption: ui.emojiCaption.value, triggerAt: Date.now() });
  TVA.log("Emoji cam ON: " + emoji.emoji);
});
ui.emojiHide.addEventListener("click", () => {
  patchEmoji({ visible: false });
  TVA.log("Emoji cam OFF");
});

/* ---------------- kiss cam ---------------- */
const kc = { visible: false, title: "KISS CAM", subtitle: "", color: "#ff2d78", triggerAt: 0 };
const kcUi = {
  fire: byId("kcFire"), again: byId("kcAgain"), hide: byId("kcHide"),
  status: byId("kcStatus"), title: byId("kcTitleInput"),
  sub: byId("kcSubInput"), color: byId("kcColor"),
};

function patchKisscam(part) {
  Object.assign(kc, part);
  renderKcUi();
  return post({ kisscam: part });
}

function renderKcUi() {
  kcUi.status.textContent = kc.visible ? "กำลังออกอากาศ" : "ปิดอยู่";
  kcUi.status.classList.toggle("live", !!kc.visible);
  kcUi.again.disabled = !kc.visible;
  if (document.activeElement !== kcUi.title) kcUi.title.value = kc.title || "";
  if (document.activeElement !== kcUi.sub) kcUi.sub.value = kc.subtitle || "";
  if (document.activeElement !== kcUi.color) kcUi.color.value = kc.color || "#ff2d78";
}

kcUi.title.addEventListener("input", () =>
  postDebounced("kcT", () => { kc.title = kcUi.title.value; return { kisscam: { title: kc.title } }; }));
kcUi.sub.addEventListener("input", () =>
  postDebounced("kcS", () => { kc.subtitle = kcUi.sub.value; return { kisscam: { subtitle: kc.subtitle } }; }));
kcUi.color.addEventListener("input", () =>
  postDebounced("kcC", () => { kc.color = kcUi.color.value; return { kisscam: { color: kc.color } }; }));

kcUi.fire.addEventListener("click", () => {
  patchKisscam({
    visible: true,
    title: kcUi.title.value,
    subtitle: kcUi.sub.value,
    color: kcUi.color.value,
    triggerAt: Date.now(),
  });
  TVA.log("Kiss cam ON");
});
/* Same graphic, fresh burst of hearts — for when the camera moves to the next
   couple and the plate should stay up. */
kcUi.again.addEventListener("click", () => patchKisscam({ triggerAt: Date.now() }));
kcUi.hide.addEventListener("click", () => {
  patchKisscam({ visible: false });
  TVA.log("Kiss cam OFF");
});

/* ---------------- custom labels ---------------- */
let labels = [];

function pushLabels() {
  /* The whole array goes every time — the server's deepMerge replaces arrays
     wholesale, so a partial array would silently drop the rest. */
  return post({ labels });
}

function newLabel() {
  return {
    id: "L" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    template: "host",
    text1: "", text2: "", text3: "",
    position: "bottom-left",
    posX: 50, posY: 50,
    scale: 100,
    color: "#00e5ff",
    font: "Kanit",
    visible: false,
  };
}

function field(labelText, node) {
  const wrap = document.createElement("label");
  wrap.className = "lbl-field";
  const span = document.createElement("span");
  span.textContent = labelText;
  wrap.appendChild(span);
  wrap.appendChild(node);
  return wrap;
}

function buildCard(l) {
  const card = document.createElement("div");
  card.className = "gfx-card label-card";
  card.dataset.id = l.id;

  /* --- header: template + on-air toggle + delete --- */
  const head = document.createElement("div");
  head.className = "gfx-row label-head";

  const tpl = document.createElement("select");
  tpl.className = "gfx-input";
  for (const [key, def] of Object.entries(TEMPLATES)) {
    const o = document.createElement("option");
    o.value = key; o.textContent = def.label;
    tpl.appendChild(o);
  }
  tpl.value = l.template;
  tpl.addEventListener("change", () => {
    l.template = tpl.value;
    renderList();
    pushLabels();
  });

  const onAir = document.createElement("button");
  const paintOnAir = () => {
    onAir.textContent = l.visible ? "⏹ เอาออก" : "▶ ขึ้นจอ";
    onAir.className = l.visible ? "btn-stop" : "btn-blue";
    card.classList.toggle("on-air", !!l.visible);
  };
  onAir.addEventListener("click", () => {
    l.visible = !l.visible;
    paintOnAir();
    pushLabels();
    TVA.log(`Label ${l.visible ? "ON" : "OFF"}: ${l.text1 || l.id}`);
  });
  paintOnAir();

  const del = document.createElement("button");
  del.className = "btn-ghost";
  del.textContent = "🗑";
  del.addEventListener("click", () => {
    labels = labels.filter((x) => x.id !== l.id);
    renderList();
    pushLabels();
  });

  head.appendChild(field("รูปแบบ", tpl));
  head.appendChild(onAir);
  head.appendChild(del);
  card.appendChild(head);

  /* --- text lines --- */
  const def = TEMPLATES[l.template] || TEMPLATES.host;
  ["text1", "text2", "text3"].forEach((key, i) => {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "gfx-input wide";
    input.value = l[key] || "";
    input.addEventListener("input", () => {
      l[key] = input.value;
      postDebounced("t" + l.id + key, () => ({ labels }));
    });
    const row = document.createElement("div");
    row.className = "gfx-row";
    row.appendChild(field(def["t" + (i + 1)], input));
    card.appendChild(row);
  });

  /* --- placement + look --- */
  const row2 = document.createElement("div");
  row2.className = "gfx-row";

  const pos = document.createElement("select");
  pos.className = "gfx-input";
  POSITIONS.forEach(([v, t]) => {
    const o = document.createElement("option");
    o.value = v; o.textContent = t;
    pos.appendChild(o);
  });
  pos.value = l.position;

  const xy = document.createElement("span");
  xy.className = "lbl-xy";
  const mkNum = (key, text) => {
    const n = document.createElement("input");
    n.type = "number"; n.min = "0"; n.max = "100"; n.className = "gfx-input narrow";
    n.value = l[key];
    n.addEventListener("input", () => {
      l[key] = Number(n.value) || 0;
      postDebounced("p" + l.id + key, () => ({ labels }));
    });
    xy.appendChild(field(text, n));
  };
  mkNum("posX", "X%");
  mkNum("posY", "Y%");
  xy.classList.toggle("hidden", l.position !== "custom");
  pos.addEventListener("change", () => {
    l.position = pos.value;
    xy.classList.toggle("hidden", l.position !== "custom");
    pushLabels();
  });

  const color = document.createElement("input");
  color.type = "color"; color.className = "gfx-color"; color.value = l.color;
  color.addEventListener("input", () => {
    l.color = color.value;
    postDebounced("c" + l.id, () => ({ labels }));
  });

  const scale = document.createElement("input");
  scale.type = "range"; scale.min = "50"; scale.max = "150"; scale.step = "5";
  scale.className = "gfx-slider"; scale.value = l.scale;
  const scaleVal = document.createElement("span");
  scaleVal.textContent = l.scale + "%";
  scale.addEventListener("input", () => {
    l.scale = Number(scale.value);
    scaleVal.textContent = l.scale + "%";
    postDebounced("s" + l.id, () => ({ labels }));
  });

  row2.appendChild(field("ตำแหน่ง", pos));
  row2.appendChild(xy);
  row2.appendChild(field("สี", color));
  row2.appendChild(field("ขนาด", scale));
  row2.appendChild(scaleVal);
  card.appendChild(row2);

  return card;
}

function renderList() {
  ui.labelList.innerHTML = "";
  if (!labels.length) {
    const empty = document.createElement("p");
    empty.className = "news-sub";
    empty.textContent = "ยังไม่มีป้าย — กด + เพิ่มป้าย เพื่อสร้างอันแรก";
    ui.labelList.appendChild(empty);
    return;
  }
  labels.forEach((l) => ui.labelList.appendChild(buildCard(l)));
}

ui.labelAdd.addEventListener("click", () => {
  labels.push(newLabel());
  renderList();
  pushLabels();
});

ui.labelHideAll.addEventListener("click", () => {
  labels.forEach((l) => { l.visible = false; });
  renderList();
  pushLabels();
  TVA.log("All labels OFF");
});

/* ---------------- server sync ----------------
   Rebuilding the cards on every push would eat keystrokes mid-typing, so the
   editor only rebuilds when the shape of the list changed on another device;
   ongoing edits to fields already on screen are left alone. */
let _shapeKey = "";

function hydrate(s) {
  if (!s) return;
  if (s.emoji) { Object.assign(emoji, s.emoji); renderEmojiUi(); }
  if (s.kisscam) { Object.assign(kc, s.kisscam); renderKcUi(); }
  if (Array.isArray(s.labels)) {
    const key = s.labels
      .map((l) => `${l.id}:${l.visible ? 1 : 0}:${l.template}:${l.position}`)
      .join("|");
    if (key !== _shapeKey) {
      _shapeKey = key;
      labels = JSON.parse(JSON.stringify(s.labels));
      renderList();
    }
  }
}

fetch("/api/state").then((r) => r.json()).then(hydrate).catch(() => {});
TVA.onGfxState(hydrate);
renderEmojiUi();
renderKcUi();
renderList();
})();
