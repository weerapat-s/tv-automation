# TV Automation

Broadcast control panel for OBS — scene cutting, on-air graphics, sports
scoreboard and VAR replay, driven from any device on the network (PC, iPad).

## Repo

<https://github.com/weerapat-s/tv-automation> — plain Node, no dependencies, no
build step, so a clone runs as-is. Working files (`state.json`, the logs, the
soundboard audio, and custom graphics) are deliberately not tracked.

On macOS see [README-MAC.md](README-MAC.md).

## Opening it

| Where | URL |
|---|---|
| On this PC | `http://localhost:4600` |
| Same Wi-Fi (iPad) | `http://<pc-lan-ip>:4600` |
| Anywhere, via Tailscale | `http://100.84.173.86:4600` |

A new device only needs the **OBS WebSocket password** — the host and port fill
themselves in from the address the page was opened on. Tick *Remember* and it
connects on its own next time.

The Wi-Fi IP changes fairly often on this machine; the Tailscale address does
not, so prefer it if a saved link stops working.

## Pages

กด **☰ เมนู** จากหน้าใดก็ได้เพื่อดูเครื่องมือทั้งหมดแบบแบ่งตามงาน และใช้
ปุ่มตัดฉากด่วนได้โดยไม่ต้องกลับหน้าหลัก บนคีย์บอร์ดกด **Ctrl+K** เพื่อเปิด
เมนูได้ทันที ส่วนค่าต่าง ๆ บันทึกอัตโนมัติ จึงไม่ต้องจำว่ากด Save แล้วหรือยัง

- **ผังรายการ** — run sheet: time, segment, and a one-click cut to its scene.
- **โฆษณา** — placeholder.
- **เล่าข่าว** — grid of the media sitting in the news scene; click one to put
  it on air.
- **กราฟิก** — ticker, lower third (10 named slots, logo, colours,
  entrance/exit animation), on-screen countdown, ad-break countdown.
  Slots are independent: show as many at once as the shot needs — a panel, both
  coaches, a pair of hosts. They sit side by side in row order, each animating
  in and out on its own, and the group stays centred on the position slider
  (clamped so it can't run off frame). More names than fit across the frame
  wrap onto a line above. **⏹ เอาออกทั้งหมด** clears the lot.
- **สกอร์บอร์ด** — football/futsal, basketball, volleyball and robot matches,
  plus the full-frame VS card.
- **VAR** — replay buffer, in/out marks, slow-motion playout, replay files.
- **เสียง** — soundboard; files come from the `sounds` folder.
- **ทัวร์นาเมนต์** — bracket, schedule, winner advancing.
- **🧩 กราฟิก HTML** — pages written outside this project. Drop an `.html`
  file into `web/custom/`, hit refresh, and the panel creates the OBS Browser
  Source for it (1920×1080) and shows/hides it like any other graphic. Nothing
  here parses the file — see [`web/custom/README.md`](web/custom/README.md) and
  the annotated `web/custom/_template.html` for the live-state API.
- **ป้าย & อิโมจิ** — giant emoji prompt for the crowd cam, kiss cam (heart
  frame, banner, floating hearts), and free-position text plates.

The sidebar on every page also carries Studio Mode (preview + TAKE) and the
Virtual Camera toggle.

## Starting up

Nothing starts by itself any more — two shortcuts on the Desktop drive the
whole rig:

| Shortcut | What it does |
|---|---|
| **เปิด TV Automation** | `start-boot.vbs` → `startup.ps1` |
| **ปิด TV Automation** | `stop-tv-automation.vbs` → `shutdown.ps1` |

Opening brings things up in this order:

1. control server on 4600, then waits until it is actually listening — OBS
   must not load the overlay Browser Source first, or that source sits on a
   connection-refused page for the whole session and no graphic ever appears;
2. OBS (stale crash sentinels cleared first), waits for WebSocket 4455;
3. OBS Deck;
4. the watchdog;
5. the control panel, in its own Chrome window (`--app`, no tabs or address bar).

Closing goes the other way round, and stops the watchdog *first* — otherwise it
sees OBS disappear and brings it straight back. OBS is closed through its
window so it removes its own sentinel; only if it refuses is it killed, and the
sentinels are then cleared by hand.

The panel asks for the OBS password the first time it is opened in that Chrome
profile — tick *Remember* and it connects on its own from then on.

`startup.log` records both. To stop the panel window opening, create
`no-autoopen.txt` in this folder.

Nothing comes back on air by itself: on restart the server clears every
"visible" flag (ticker, lower third, scoreboard, VS card, bracket, emoji, kiss
cam, labels, countdowns) and keeps only the setup — logos, colours, names,
scene mapping.

The watchdog restarts OBS or the server if either dies while the rig is up.
Only one copy can run at a time (a global mutex), so a second launch exits
instead of racing the first. Shutting down leaves `watchdog-off.txt` behind to
hold it off; the next start-up deletes that file, so a shutdown today can't
leave the rig unguarded tomorrow.

## On a tablet

The panel is laid out for a desktop first, with three breakpoints under it:

- **under 1100 px** — the sidebar moves below the content as a two-column strip
  of buttons, the tab bar scrolls sideways instead of shrinking, and wide
  tables scroll inside their own card (their columns keep a 620 px minimum so
  they stay readable rather than being squeezed to two characters);
- **under 900 px** — a knockout tie puts each side on its own line, so a team
  name and its score always stay together;
- **under 620 px** — the sidebar becomes a single column and field labels sit
  above their inputs.

On any touch screen the inputs are 16 px (below that iOS zooms the whole page
in when a field is focused) and the buttons get bigger hit areas.

## Keeping it quick on the iPad

Typing used to stutter badly on the tablet. Three things were moving megabytes
per keystroke, all now fixed:

- **The server broadcast the whole state on every change.** Logos live inside
  that state as data URIs, so one keystroke pushed ~7 MB to every connected
  device. SSE now sends the full state once, on connect (`{t:"f"}`), and after
  that only the patch that was merged (`{t:"p"}`) — a few dozen bytes. Clients
  merge it locally.
- **POST /api/state echoed the whole state back.** It now answers `{ok:true}`.
- **Uploaded pictures were stored at full camera resolution.** Every upload is
  scaled down in the browser first (`TVA.readImageScaled`, WebP where the
  browser can, PNG on Safari) — 256 px for team logos, 320 px for lower-third
  photos. Nothing is ever displayed larger than that.

Measured after the change: state 6.8 MB → 73 KB, per-keystroke push ~7 MB → 61
bytes.

If typing ever feels heavy again, check the size first:

```bash
curl -s http://localhost:4600/api/state | wc -c
```

## What runs where

| Piece | Port | Started by |
|---|---|---|
| TV Automation server | 4600 | `startup.ps1`, step 1 |
| OBS Studio (WebSocket) | 4455 | `startup.ps1`, step 2 |
| OBS Deck (separate project) | 4500 | `startup.ps1`, step 3 |
| Watchdog | — | `startup.ps1`, step 4 |
| Control panel window | — | `startup.ps1`, step 5 |

`start-tv-automation.vbs` still exists and starts the server on its own — that
is what the watchdog calls when only the server needs bringing back, so it must
not also start OBS or open a window.

The **watchdog** checks every 15 s that OBS and the control server are alive and
restarts whichever is missing — OBS has gone down unexpectedly on this machine
more than once, and losing it mid-broadcast takes the whole system with it.
It writes to `watchdog.log`.

To stop the watchdog interfering (e.g. you are deliberately closing OBS),
create an empty file called **`watchdog-off.txt`** in this folder. Delete it to
re-arm.

## Graphics in OBS

The graphics come from a **Browser Source named `TV Automation Overlay`**
pointing at `http://localhost:4600/overlay.html`, present in each broadcast
scene. OBS caches that page, so after the overlay changes it can keep showing
an older build — press **🔄 รีเฟรช Overlay ใน OBS** in the sidebar of any page
rather than restarting OBS.

`overlay-preview.html` shows the same overlay over a mock camera frame, for
checking how something looks without putting it on air.

## Settings and state

Everything the show needs — logos, colours, name rows, team details, scene
mapping — is held by the server and saved to **`state.json`**, so it survives a
restart. Anything "on air" (ticker, lower third, scoreboard, replay) is
deliberately cleared on startup so nothing claims to be live after a restart.

Scene mapping lives on the server rather than per-device, so the iPad does not
need setting up separately.

## Before a live show

1. Open the panel and check it connects (no red *OBS หลุด* banner).
2. Check the scene mapping under **⚙️ ตั้งค่าฉาก**.
3. For VAR: enable the replay buffer in OBS itself —
   *Settings → Output → Enable Replay Buffer*. No WebSocket request can turn
   this on, so the page can only tell you it is off.
4. Keep the VAR page in the foreground while a replay is on air — a background
   browser tab has its timers throttled, which can make the clip run past its
   OUT point.
