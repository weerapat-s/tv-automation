# TV Automation บน Mac

คู่มือนี้สำหรับคนที่จะเอาโปรเจกต์ไปทำต่อบน macOS — ตัวระบบเป็น Node เปล่า ๆ ไม่มี dependency
ไม่มีขั้นตอน build อะไรทั้งสิ้น ที่ผูกกับ Windows มีแค่สคริปต์เปิด–ปิดเครื่อง (`.vbs` / `.ps1`)
ซึ่งบน Mac ไม่ต้องใช้

## 1. สิ่งที่ต้องมี

| อะไร | หมายเหตุ |
|---|---|
| Node.js 18 ขึ้นไป | `brew install node` (เช็คด้วย `node -v`) |
| OBS Studio 28 ขึ้นไป | มี obs-websocket v5 มาในตัวแล้ว ไม่ต้องลง plugin |
| Git | มากับ Xcode Command Line Tools |

## 2. โคลนแล้วรัน

```bash
git clone https://github.com/weerapat-s/tv-automation.git
cd tv-automation
node server.js
```

เปิดเบราว์เซอร์ไปที่ <http://localhost:4600>

ปิดเซิร์ฟเวอร์ด้วย `Ctrl-C` ในหน้าต่าง Terminal นั้น

## 3. เปิด OBS WebSocket

OBS → เมนู **Tools → WebSocket Server Settings**

- ติ๊ก **Enable WebSocket server**
- Port `4455`
- **Show Connect Info** เพื่อดู/ตั้งรหัสผ่าน

กลับมาที่หน้าเว็บ กรอก Host `127.0.0.1`, Port `4455`, รหัสผ่านที่ตั้งไว้ แล้วติ๊ก *Remember*
รหัสผ่านเก็บใน localStorage ของเบราว์เซอร์เครื่องนั้น ไม่ได้ถูกส่งไปเก็บที่เซิร์ฟเวอร์

## 4. ใส่ Overlay เข้า OBS

ในฉากที่จะออกอากาศ กด **+ → Browser**

| ช่อง | ค่า |
|---|---|
| URL | `http://localhost:4600/overlay.html` |
| Width | 1920 |
| Height | 1080 |

แล้วลากให้อยู่บนสุดของ stack กราฟิกทุกตัว (ป้ายชื่อ ticker สกอร์บอร์ด นับถอยหลัง คิสแคม ฯลฯ)
ออกทาง Browser Source ตัวนี้ตัวเดียว

> ถ้าเปิด OBS ก่อนเซิร์ฟเวอร์ Browser Source จะค้างหน้า "connection refused" ทั้งเซสชัน
> — สั่ง `node server.js` ให้ขึ้นก่อนแล้วค่อยเปิด OBS หรือกดปุ่ม **🔄 รีเฟรช Overlay ใน OBS**
> ในแถบข้างของหน้าคุม

## 5. สคริปต์เปิด–ปิด (เทียบเท่าชอร์ตคัตบน Windows)

บน Windows มีชอร์ตคัต 2 อันบนเดสก์ท็อป (`start-boot.vbs` / `stop-tv-automation.vbs`)
บน Mac สร้างไฟล์ `.command` แล้วดับเบิลคลิกได้เหมือนกัน:

```bash
cat > start-tv-automation.command <<'EOF'
#!/bin/bash
cd "$(dirname "$0")"
open -a "OBS" --args --disable-shutdown-check
node server.js
EOF
chmod +x start-tv-automation.command
```

ลำดับสำคัญ: เซิร์ฟเวอร์ต้องขึ้นก่อน OBS โหลด Browser Source เสมอ — ถ้าจะให้ชัวร์ ใส่หน่วงไว้:

```bash
node server.js &
until curl -s -o /dev/null http://localhost:4600/api/state; do sleep 1; done
open -a "OBS"
```

## 6. ให้ไอแพด / เครื่องอื่นในวงเดียวกันต่อเข้ามา

ดู IP ของ Mac: **System Settings → Network** หรือ

```bash
ipconfig getifaddr en0
```

แล้วเปิดจากไอแพดที่ `http://<ip-ของ mac>:4600`

หน้าเว็บเติม Host/Port ให้เองจาก address ที่เปิดมา เหลือแค่กรอกรหัส OBS ครั้งเดียว
ครั้งแรกที่มีเครื่องอื่นต่อเข้ามา macOS จะถามอนุญาต incoming connection ให้กด Allow

## 7. ทำกราฟิกเอง (ส่วนที่จะเอาไปทำต่อ)

วางไฟล์ `.html` ไว้ใน `web/custom/` แล้วรีเฟรชแท็บ **🧩 กราฟิก HTML** ในหน้าคุม
กด "เพิ่มเข้า OBS" ระบบสร้าง Browser Source ให้เอง แล้วสั่งขึ้นจอ–เอาออกได้จากหน้าคุม/ไอแพด

รายละเอียด API และตัวอย่างอยู่ใน [`web/custom/README.md`](web/custom/README.md)
และไฟล์ตั้งต้น [`web/custom/_template.html`](web/custom/_template.html)

แก้ไฟล์แล้วไม่เห็นผล = Browser Source ยัง cache ของเก่าอยู่ กด **🔄 รีเฟรชใน OBS** ที่การ์ดนั้น

## 8. อะไรที่ใช้ไม่ได้บน Mac

| ไฟล์ | ทำอะไร | บน Mac |
|---|---|---|
| `startup.ps1`, `shutdown.ps1` | ลำดับเปิด–ปิดทั้งชุด | ใช้ `.command` ในข้อ 5 แทน |
| `*.vbs` | ตัวเรียกสคริปต์แบบไม่มีหน้าต่าง | ไม่ต้องใช้ |
| `watchdog.ps1` | คอยเปิด OBS/เซิร์ฟเวอร์กลับถ้าดับ | ถ้าอยากได้ ทำเป็น launchd `KeepAlive` |
| หน้าคุมแบบหน้าต่างเดี่ยว | `chrome --app=` | `open -na "Google Chrome" --args --app=http://localhost:4600` |

ตัวเซิร์ฟเวอร์ (`server.js`) กับหน้าเว็บทั้งหมดใน `web/` ทำงานเหมือนกันทุกอย่างทั้งสองระบบ
