# WASHCONNECT

**ระบบเครื่องซักผ้าส่วนกลางคอนโดมิเนียม (Web Application)**  
CE306 Mini Project · จัดทำโดย **นางสาวแพรวา ฤากิจนา** (รหัส 68111918)

🔗 **GitHub:** https://github.com/Phraewa04/Ce306  
🔗 **QR เปิดแอปบนมือถือ (ถาวร):** https://phraewa04.github.io/Ce306/wash/

---

## 📌 สารบัญ
- [ฟังก์ชันหลัก](#ฟังก์ชันหลัก)
- [เทคโนโลยีที่ใช้](#เทคโนโลยีที่ใช้)
- [วิธีติดตั้งและใช้งาน](#วิธีติดตั้งและใช้งาน)
- [รหัสสำหรับทดสอบ](#รหัสสำหรับทดสอบ)
- [การชำระเงินแบบจำลอง (DEMO)](#การชำระเงินแบบจำลอง-demo)
- [การเข้าถึงผ่านมือถือ / Cloudflare Tunnel](#การเข้าถึงผ่านมือถือ--cloudflare-tunnel)
- [ไฟล์สไลด์และหลักฐานผลการทำงาน](#ไฟล์สไลด์และหลักฐานผลการทำงาน)
- [โครงสร้างโปรเจกต์](#โครงสร้างโปรเจกต์)

---

## ✅ ฟังก์ชันหลัก
1. ลูกบ้านเข้าสู่ระบบด้วย **เลขห้อง + รหัส**
2. เลือกตู้ซักผ้า ระยะเวลา และดูค่าซักโดยประมาณ
3. จองตู้ / ยกเลิกการจอง / นับถอยหลังและแจ้งเตือนเมื่อซักเสร็จ
4. ชำระเงินผ่าน **QR จำลอง (DEMO)** หรือเหรียญ 5/10 บาทที่ตู้
5. หน้าแอดมิน: เพิ่ม–ลบตู้ จัดการลูกบ้าน ตรวจสอบตู้ที่ซักเสร็จ
6. **ประวัติการใช้งานรายวันแยกตามตู้** พร้อม audit log อัตโนมัติใน PostgreSQL
7. รองรับการใช้งานบนมือถือผ่าน Cloudflare Tunnel

## 🛠️ เทคโนโลยีที่ใช้
| ส่วน | เทคโนโลยี |
|---|---|
| Frontend | HTML5, CSS3, JavaScript (Responsive) |
| Backend | Node.js (built-in `http`), RESTful API |
| Database | PostgreSQL 18 (instance อิสระ **Ce 306**, port `5434`) + `pg` driver |
| ระบบชำระ | `qrcode`, `promptpay-qr` |
| อื่นๆ | pgAdmin 4, Cloudflare Quick Tunnel, VS Code, Trigger/View ใน PostgreSQL |

---

## 🚀 วิธีติดตั้งและใช้งาน

### 1. เตรียมไฟล์
```bash
git clone https://github.com/Phraewa04/Ce306.git
cd Ce306/Miniproject_Wash
npm install
```

### 2. เริ่มฐานข้อมูล PostgreSQL
โปรเจกต์ใช้ cluster อิสระชื่อ **Ce 306** (แยกจาก PostgreSQL 17/18)

- ดับเบิลคลิก `C:\Users\prawa\Ce306PG\start.bat`
- ตรวจสอบว่า port `5434` เปิดอยู่

ค่าเริ่มต้น (แก้ได้ด้วย environment variable):

| ตัวแปร | ค่าเริ่มต้น |
|---|---|
| `PGHOST` | `127.0.0.1` |
| `PGPORT` | `5434` |
| `PGDATABASE` | `mini_project_wash` |
| `PGUSER` | `postgres` |
| `PGPASSWORD` | `postgres` |

ตารางและคอลัมน์ที่จำเป็นจะถูกสร้างอัตโนมัติตอนเริ่มเซิร์ฟเวอร์

### 3. รันเซิร์ฟเวอร์
```bash
npm start
```
เปิด browser ที่ `http://localhost:3000`

### 4. ตรวจสอบว่าระบบพร้อม
```bash
curl http://localhost:3000/api/config
```
ต้องตอบ `{"ok":true,"promptpayConfigured":true,"demoMode":true,...}`

---

## 🔑 รหัสสำหรับทดสอบ

| ผู้ใช้ | ช่องทาง | รหัส |
|---|---|---|
| ลูกบ้าน | ห้อง `101` | `5101` |
| ลูกบ้าน | ห้อง `102 ... 124` | `5102 ... 5124` |
| แอดมิน | หน้า `/admin.html` | `admin1234` |

> มีลูกบ้านทั้งหมด **24 คน** ชื่อและรหัสไม่ซ้ำกัน

---

## 💳 การชำระเงินแบบจำลอง (DEMO)
ค่าเริ่มต้น `DEMO_MODE=true` → QR **ไม่ใช่ PromptPay จริง**

- แสกนด้วยกล้องมือถือจะขึ้นข้อความ: **"ทดสอบเท่านั้น ห้ามโอนเงิน — WASHCONNECT DEMO | จำนวน <x> บาท"**
- ไม่มีวันหมดอายุ (ไม่ฝังวัน/เวลา)
- ระบบยังบันทึก `payment_method`, `paid`, `paid_at` ลงตาราง `bookings` เหมือนการจ่ายจริง

ต้องการใช้ PromptPay จริง:
```powershell
$env:DEMO_MODE = "false"
npm start
```

---

## 📱 การเข้าถึงผ่านมือถือ / Cloudflare Tunnel

### QR ถาวรสำหรับสไลด์ / Canva
```
https://phraewa04.github.io/Ce306/wash/
```
ไฟล์ QR ความละเอียดสูง: **`WASHCONNECT-QR.png`**

หน้านี้เป็น redirect บน GitHub Pages → เด้งไปยัง tunnel ปัจจุบัน  
**QR ตัวเดิมใช้ได้ตลอด แม้ restart cloudflared**

### หลัง restart tunnel ทุกครั้ง
```powershell
powershell.exe -ExecutionPolicy Bypass -File "update-permanent-url.ps1"
```
สคริปต์จะอ่าน URL ล่าสุดจาก `C:\Users\prawa\cloudflared\tunnel.log` แล้วอัปเดตหน้า redirect + push ขึ้น GitHub

หรือเปิด tunnel ใหม่ด้วย:
```
start-tunnel.bat
```

---

## 📊 ไฟล์สไลด์และหลักฐานผลการทำงาน

| ไฟล์ | รายละเอียด |
|---|---|
| `MiniProject_Phraewa_68111918.pdf` | สไลด์นำเสนอ 8 หน้า (พิมพ์จาก `presentation.html`) |
| `presentation.html` | สไลด์ต้นฉบับ — กด F11 นำเสนอ, ← → เปลี่ยนหน้า |
| `WASHCONNECT-QR.png` | QR ถาวรสำหรับใส่ Canva / สไลด์ |
| `evidence/01-home.png` | ภาพหน้าจอหน้าหลักของระบบ |
| `evidence/02-system-evidence.png` | หลักฐานข้อมูลจริง: ตู่, สรุปDaily, ประวัติ, ลูกบ้าน, QR จำลอง |
| `evidence/evidence.html` | หน้าหลักฐานที่สร้างจาก REST API |
| `README-PostgreSQL.md` | รายละเอียดฐานข้อมูล, View, Trigger, เช็กลิสต์ก่อนพรีเซนต์ |

สร้างหลักฐานใหม่ได้ด้วย:
```bash
node generate-evidence.js
```

---

## 📁 โครงสร้างโปรเจกต์
```
Miniproject_Wash/
├── server.js                    # Node.js API + PostgreSQL pool + QR endpoints
├── public/
│   ├── index.html               # หน้าลูกบ้าน
│   ├── admin.html               # หน้าแอดมิน
│   ├── css/style.css
│   └── js/{resident,admin}.js
├── data/db.json                 # snapshot mirror (ไม่ได้ใช้เป็นแหล่งข้อมูลหลัก)
├── evidence/                    # ภาพหลักฐานผลการทำงาน
├── presentation.html            # สไลด์นำเสนอ
├── WASHCONNECT-QR.png           # QR ถาวร
├── README.md                    # ไฟล์นี้
├── README-PostgreSQL.md
├── update-permanent-url.ps1     # อัปเดตปลายทาง redirect หลัง restart tunnel
├── update-slide-qr.js           # สร้าง QR ถาวรใหม่
├── generate-evidence.js         # สร้างหน้าหลักฐานจาก API
└── start-tunnel.bat             # restart Cloudflare Quick Tunnel
```

---

## 📦 ไฟล์ส่งงาน
```
MiniProject_Phraewa_68111918.zip
```
ประกอบด้วย: source code, README, สไลด์ PDF, ภาพหลักฐาน, QR และสคริปต์ช่วยต่างๆ  
(ไม่รวม `node_modules` — รัน `npm install` แทน)

📤 ส่งผ่าน: https://github.com/Phraewa04/Ce306
