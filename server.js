"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 4600;
const WEB_DIR = path.join(__dirname, "web");

/* Graphics written outside this project get dropped into web/custom, so the
   table has to cover whatever someone building a page normally reaches for —
   an unknown type is served as a download and the browser shows nothing. */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

/* ----------------------------------------------------------
   Shared live state (ticker / lowerthird / countdown / ad-break)
   In-memory only — resets when the server restarts.
   Pushed to every connected page (control pages + OBS overlay) via SSE.
   ---------------------------------------------------------- */
function emptyRow() { return { name: "", position: "", photo: "", visible: false }; }

/* One knockout tie: two slots, their scores and which side each is on. */
function emptyTie(label) {
  return {
    label,
    t1Name: "", t1Score: 0, t1Color: "red",
    t2Name: "", t2Score: 0, t2Color: "blue",
    done: false,
  };
}

let liveState = {
  ticker: { text: "", active: false, speed: 6, label: "ถ่ายทอดสด", colorFrom: "#b91c1c", colorTo: "#7c2d12" },
  lowerthird: {
    font: "Kanit",
    scale: 0.9,
    posX: 50,
    posPrefix: "ตำแหน่ง:",
    anim: "slideup", // slideup | slideleft | fade | zoom
    defaultLogo: "", // used by any row that has no photo of its own
    gradientFrom: "#1d4ed8",
    gradientTo: "#dc2626",
    nameColor: "#ffffff",
    posColor: "#ffffff",
    rows: Array.from({ length: 10 }, emptyRow),
  },
  countdown: { active: false, endsAt: null, label: "" },
  adbreak: { active: false, endsAt: null },
  scoreboard: {
    visible: false,
    sport: "football", // football | basketball | volleyball | robot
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
    scoreA: 0,
    scoreB: 0,
    foulsA: 0,
    foulsB: 0,
    /* Clock is stored as "value at updatedAt" + running flag, so every device
       (control pages AND the OBS overlay) can tick it locally in sync without
       the server having to stream a tick every second. */
    clock: { valueMs: 0, running: false, updatedAt: 0, direction: "up" },
    shotClock: { valueMs: 24000, running: false, updatedAt: 0 },
    penaltyA: [], // "goal" | "miss"
    penaltyB: [],
    volleyball: { currentSet: 1, serving: "A", sets: [] }, // sets: [{a,b}]
    /* Robot matches: the fouls counters are reused as the retry count (same
       place on the bar, relabelled RETRY), so only the match number is new. */
    robot: { matchNo: 1 },
    /* Full-screen matchup card. Separate from `visible` (the score bar) so
       the VS card can be put up on its own before kick-off. */
    versus: { visible: false, subtitle: "" },
  },
  replay: { file: "", inSec: 0, outSec: 0, loop: true, playing: false, speed: 100 },
  /* Which real OBS scenes/sources the buttons drive. Kept on the server, not
     in each browser's localStorage, so a second device (the iPad) is usable
     immediately instead of having to be mapped again. */
  scenes: { news: "", camera: "", ad: "", replayScene: "", replaySource: "" },
  /* Transition used for every scene cut. Shared so the iPad and the PC can't
     disagree about whether the show is cutting or fading. */
  transition: { name: "Fade", durationMs: 300 },
  /* Audience-participation graphic: a big emoji with a prompt, for asking the
     crowd to pull that face while the camera is on them. */
  emoji: {
    visible: false,
    emoji: "😀",
    caption: "กล้องกำลังจับคุณ! ทำหน้าเหมือน EMOJI นี้",
    triggerAt: 0,          // bumped on each fire so the overlay can re-animate
  },
  /* Kiss cam: heart frame + banner thrown over the crowd camera. */
  kisscam: {
    visible: false,
    title: "KISS CAM",
    subtitle: "กล้องจับคุณอยู่!",
    color: "#ff2d78",
    triggerAt: 0,          // bumped on each fire so the overlay can re-animate
  },
  /* Free-standing text plates the operator can place anywhere on frame. */
  labels: [],              // [{id, template, text1..3, position, posX, posY, scale, color, font, visible}]
  /* Knockout bracket + group-stage schedule, ported from the user's robot
     tournament app. `bracket.visible` drives a full-frame overlay; the match
     list is the operator's run sheet and can push a fixture straight into the
     scoreboard. */
  tournament: {
    visible: false,
    title: "TOP 8 TOURNAMENT",
    champion: "",
    bracket: {
      qfE: emptyTie("QUARTER-FINAL E"),
      qfF: emptyTie("QUARTER-FINAL F"),
      qfG: emptyTie("QUARTER-FINAL G"),
      qfH: emptyTie("QUARTER-FINAL H"),
      sfI: emptyTie("SEMI-FINAL 1"),
      sfJ: emptyTie("SEMI-FINAL 2"),
      final: emptyTie("GRAND FINAL"),
    },
    teams: [],    // [{id, name, group}]
    matches: [],  // [{id, time, red, blue, redScore, blueScore, done}]
  },
};

/* ----------------------------------------------------------
   Soundboard
   Audio files live in sounds/ next to the server. Same containment rules as
   the replay files: bare filename, known audio extension, re-resolved inside
   the folder.
   ---------------------------------------------------------- */
const SOUND_DIR = path.join(__dirname, "sounds");
const AUDIO_EXT = new Set([".mp3", ".wav", ".m4a", ".ogg", ".aac", ".flac"]);

function safeSoundPath(name) {
  if (!name) return null;
  const base = path.basename(String(name));
  if (!AUDIO_EXT.has(path.extname(base).toLowerCase())) return null;
  const full = path.resolve(SOUND_DIR, base);
  const root = path.resolve(SOUND_DIR) + path.sep;
  return full.startsWith(root) ? full : null;
}

/* ----------------------------------------------------------
   Custom graphics
   Pages written outside this project (by someone else, in whatever tool they
   like) are dropped into web/custom and served like any other file. Nothing
   here interprets them — the folder is only listed so the control page can
   hand OBS the right URL instead of the operator typing paths by hand.

   Names starting with "_" are skipped: that's how the template and any
   work-in-progress stay out of the on-air list.
   ---------------------------------------------------------- */
const CUSTOM_DIR = path.join(WEB_DIR, "custom");

function listCustomGraphics() {
  try {
    return fs
      .readdirSync(CUSTOM_DIR, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.html?$/i.test(e.name) && !e.name.startsWith("_"))
      .map((e) => {
        const stat = fs.statSync(path.join(CUSTOM_DIR, e.name));
        return { name: e.name, size: stat.size, modified: stat.mtimeMs };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    return [];
  }
}

/* ----------------------------------------------------------
   Persistence
   Everything above is the show's setup — logos, colours, name rows, scene
   mapping — so losing it on every restart means re-entering it before each
   broadcast. Saved to disk on change (debounced) and restored on boot.
   Live/among-the-moment fields are deliberately reset at startup: nothing
   should still claim to be on air after the server was down.
   ---------------------------------------------------------- */
const STATE_FILE = path.join(__dirname, "state.json");
let saveTimer = null;

/* Written to a temp file and renamed into place: a crash or power loss
   half-way through a direct write would leave truncated JSON, and the next
   start would come up with the whole show setup gone. */
function persistState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = STATE_FILE + ".tmp";
    fs.writeFile(tmp, JSON.stringify(liveState, null, 1), (err) => {
      if (err) { console.error("Could not save state:", err.message); return; }
      fs.rename(tmp, STATE_FILE, (err2) => {
        if (err2) console.error("Could not replace state file:", err2.message);
      });
    });
  }, 400);
}

function restoreState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    deepMerge(liveState, saved);

    // don't come back up pretending something is still live
    liveState.ticker.active = false;
    liveState.countdown = { active: false, endsAt: null, label: "" };
    liveState.adbreak = { active: false, endsAt: null };
    liveState.replay.playing = false;
    liveState.scoreboard.visible = false;
    liveState.scoreboard.clock.running = false;
    liveState.scoreboard.shotClock.running = false;
    (liveState.lowerthird.rows || []).forEach((r) => { r.visible = false; });
    liveState.emoji.visible = false;
    liveState.kisscam.visible = false;
    (liveState.labels || []).forEach((l) => { l.visible = false; });
    liveState.scoreboard.versus.visible = false;
    liveState.tournament.visible = false;

    console.log("Restored saved setup from state.json");
  } catch (err) {
    console.error("Could not read state.json:", err.message);
  }
}

/* ----------------------------------------------------------
   Replay files
   The directory is not guessed — the control page reads it from OBS itself
   (GetRecordDirectory over the OBS WebSocket) and posts it here once. Every
   file request is then reduced to a bare filename and re-resolved inside that
   directory, so a crafted name can't escape it.
   ---------------------------------------------------------- */
const VIDEO_EXT = new Set([".mp4", ".mkv", ".mov", ".flv", ".ts", ".m4v"]);
let replayDir = "";

function safeReplayPath(name) {
  if (!replayDir || !name) return null;
  const base = path.basename(String(name));
  if (!VIDEO_EXT.has(path.extname(base).toLowerCase())) return null;
  const full = path.resolve(replayDir, base);
  const root = path.resolve(replayDir) + path.sep;
  return full.startsWith(root) ? full : null;
}

const sseClients = new Set();

/* Messages are {t, s}: "f" carries the whole state (sent once, when a client
   connects), "p" carries just the patch that was merged.

   Broadcasting the whole state on every change is what made the iPad stutter
   while typing: the show setup holds base64 logos, so a single keystroke
   pushed several megabytes to every connected device. A patch is a few dozen
   bytes. */
function broadcastPatch(patch) {
  const payload = `data: ${JSON.stringify({ t: "p", s: patch })}\n\n`;
  for (const res of sseClients) res.write(payload);
}

function deepMerge(target, patch) {
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val && typeof val === "object" && !Array.isArray(val) && target[key] && typeof target[key] === "object") {
      deepMerge(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 25 * 1024 * 1024) { reject(new Error("Body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

/* ---------------------------------------------------------- */

const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent(req.url.split("?")[0]);

  if (urlPath === "/api/state" && req.method === "GET") {
    sendJson(res, 200, liveState);
    return;
  }

  if (urlPath === "/api/state" && req.method === "POST") {
    try {
      const raw = await readBody(req);
      const patch = raw ? JSON.parse(raw) : {};
      deepMerge(liveState, patch);
      broadcastPatch(patch);
      persistState();
      /* Deliberately not echoing the state back: the sender already has it,
         and returning it would put the same megabytes back on the wire. */
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { error: String(err.message || err) });
    }
    return;
  }

  /* ---- replay: where OBS writes recordings ---- */
  if (urlPath === "/api/replay-dir" && req.method === "POST") {
    try {
      const { dir } = JSON.parse((await readBody(req)) || "{}");
      if (!dir || !fs.existsSync(dir)) { sendJson(res, 400, { error: "ไม่พบโฟลเดอร์" }); return; }
      replayDir = dir;
      sendJson(res, 200, { ok: true, dir: replayDir });
    } catch (err) {
      sendJson(res, 400, { error: String(err.message || err) });
    }
    return;
  }

  if (urlPath === "/api/replays" && req.method === "GET") {
    if (!replayDir) { sendJson(res, 200, { dir: "", files: [] }); return; }
    fs.readdir(replayDir, { withFileTypes: true }, (err, entries) => {
      if (err) { sendJson(res, 200, { dir: replayDir, files: [] }); return; }
      const files = entries
        .filter((e) => e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase()))
        .map((e) => {
          const st = fs.statSync(path.join(replayDir, e.name));
          return { name: e.name, size: st.size, mtime: st.mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      sendJson(res, 200, { dir: replayDir, files });
    });
    return;
  }

  /* Range support matters here: without it the browser can't scrub the
     preview video, only play it straight through. */
  if (urlPath === "/api/replay-file" && req.method === "GET") {
    const name = new URL(req.url, "http://localhost").searchParams.get("name");
    const full = safeReplayPath(name);
    if (!full || !fs.existsSync(full)) { res.writeHead(404); res.end("Not found"); return; }

    const stat = fs.statSync(full);
    const range = req.headers.range;
    const type = path.extname(full).toLowerCase() === ".mp4" ? "video/mp4" : "video/x-matroska";

    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (start >= stat.size || end >= stat.size || start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": type,
      });
      fs.createReadStream(full, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { "Content-Length": stat.size, "Accept-Ranges": "bytes", "Content-Type": type });
      fs.createReadStream(full).pipe(res);
    }
    return;
  }

  if (urlPath === "/api/replay-delete" && req.method === "POST") {
    try {
      const { name } = JSON.parse((await readBody(req)) || "{}");
      const full = safeReplayPath(name);
      if (!full || !fs.existsSync(full)) { sendJson(res, 400, { error: "ไม่พบไฟล์" }); return; }
      fs.unlinkSync(full);
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { error: String(err.message || err) });
    }
    return;
  }

  /* ---- soundboard ---- */
  if (urlPath === "/api/sounds" && req.method === "GET") {
    fs.mkdir(SOUND_DIR, { recursive: true }, () => {
      fs.readdir(SOUND_DIR, { withFileTypes: true }, (err, entries) => {
        if (err) { sendJson(res, 200, { dir: SOUND_DIR, files: [] }); return; }
        const files = entries
          .filter((e) => e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase()))
          .map((e) => ({ name: e.name, path: path.join(SOUND_DIR, e.name) }))
          .sort((a, b) => a.name.localeCompare(b.name, "th"));
        sendJson(res, 200, { dir: SOUND_DIR, files });
      });
    });
    return;
  }

  /* Browser preview of a sound, so the operator can check one without
     putting it to air. */
  if (urlPath === "/api/sound-file" && req.method === "GET") {
    const name = new URL(req.url, "http://localhost").searchParams.get("name");
    const full = safeSoundPath(name);
    if (!full || !fs.existsSync(full)) { res.writeHead(404); res.end("Not found"); return; }
    const stat = fs.statSync(full);
    res.writeHead(200, { "Content-Length": stat.size, "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes" });
    fs.createReadStream(full).pipe(res);
    return;
  }

  if (urlPath === "/api/custom-graphics" && req.method === "GET") {
    sendJson(res, 200, { dir: CUSTOM_DIR, files: listCustomGraphics() });
    return;
  }

  if (urlPath === "/api/events" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ t: "f", s: liveState })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  /* ---- static files ---- */
  let reqPath = urlPath;
  if (reqPath === "/") reqPath = "/index.html";
  const filePath = path.join(WEB_DIR, reqPath);

  if (!filePath.startsWith(WEB_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store, must-revalidate",
    });
    res.end(data);
  });
});

/* A broadcast server must not die from one bad request. Without these, a
   single unexpected throw takes the whole control system off air mid-show;
   logging and carrying on is far better than exiting. */
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception (server kept running):", err && err.stack ? err.stack : err);
});
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection (server kept running):", reason);
});
server.on("clientError", (err, socket) => {
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

/* Dropped SSE sockets would otherwise accumulate as dead writers. */
setInterval(() => {
  for (const res of sseClients) {
    if (res.writableEnded || res.destroyed) sseClients.delete(res);
  }
}, 30000).unref();

restoreState();
/* Created up front so the drop-in folder is there to be found, not something
   that only appears once someone knows to make it. */
try { fs.mkdirSync(CUSTOM_DIR, { recursive: true }); } catch (_) {}

server.listen(PORT, () => {
  console.log(`TV Automation server running: http://localhost:${PORT}`);
});
