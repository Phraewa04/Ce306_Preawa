# WASHCONNECT

**ระบบเครื่องซักผ้าส่วนกลางคอนโดมิเนียม (Web Application)**  
CE306 Mini Project · นางสาวแพรวา ฤากิจนา · รหัส 68111918

## 🔗 Links
- **GitHub:** https://github.com/Phraewa04/Ce306
- **QR เปิดแอปบนมือถือ (ถาวร):** https://phraewa04.github.io/Ce306/wash/

## 📦 ไฟล์ที่ส่ง
| ไฟล์ | รายละเอียด |
|---|---|
| `MiniProject_Phraewa_68111918.pdf` | สไลด์นำเสนอ |
| `server.js`, `public/`, `package.json`, `package-lock.json`, `data/db.json` | Source Code |
| `README.md` | วิธีติดตั้งและใช้งาน (ไฟล์นี้) |
| `evidence/`, `รูปภาพหรือหลักฐานผลการทำงานของระบบ/`, `WASHCONNECT-QR.png` | รูปภาพ / หลักฐานผลการทำงาน |
| `MiniProject_Phraewa_68111918.zip` | ไฟล์บีบอัดสำหรับส่งงาน |

### 📦 รายการส่งงาน (Submission)
- ✅ ไฟล์สไลด์นำเสนอ: `MiniProject_Phraewa_68111918.pdf` (หรือ `.pptx`)
- ✅ Source Code ของโปรเจกต์: `server.js`, `public/`, `package.json`, `package-lock.json`
- ✅ `README.md` — อธิบายวิธีติดตั้งและใช้งาน
- ✅ รูปภาพ / หลักฐานผลการทำงาน: `evidence/`, `รูปภาพหรือหลักฐานผลการทำงานของระบบ/`
- ✅ Link GitHub: https://github.com/Phraewa04/Ce306/tree/main/Miniproject_Wash
- ✅ ไฟล์บีบอัดชื่อตามรูปแบบ `MiniProject_Name_รหัสนักศึกษาXX.zip` → `MiniProject_Phraewa_68111918.zip`

---

## ✅ ฟังก์ชันหลัก
1. ลูกบ้านเข้าสู่ระบบด้วย **เลขห้อง + รหัส**
2. เลือกตู้ซักผ้า ระยะเวลา ดูค่าซัก และจอง / ยกเลิกการจอง
3. นับถอยหลัง แจ้งเตือนเมื่อซักเสร็จ
4. ชำระเงินผ่าน **QR จำลอง (DEMO)** หรือเหรียญที่ตู้
5. หน้าแอดมิน: จัดการตู้ / ลูกบ้าน / ตรวจสอบตู้ที่ซักเสร็จ
6. ประวัติการใช้งานรายวันแยกตามตู้ (trigger + view ใน PostgreSQL)
7. **คืนเงินอัตโนมัติเมื่อยกเลิก**: ถ้าจ่ายด้วย QR แล้วยกเลิก หน้าเว็บจะแจ้งว่าจะโอนคืนผ่าน PromptPay ตามเบอร์ลูกบ้าน และแอดมินเห็นรายการรอคืนเงินในหน้าแอดมินเพื่อกดยืนยันการโอนคืน
8. **แดชบอร์ดแอดมิน**: การ์ดสรุปประวัติการใช้งานรายวัน (ใช้งาน / ยกเลิก / รายได้รวม / แยกตามตู้) อ่านข้อมูลจาก PostgreSQL โดยตรง ตรงกับ pgAdmin

## 🛠️ เทคโนโลยีที่ใช้
| ส่วน | เทคโนโลยี |
|---|---|
| Frontend | HTML5, CSS3, JavaScript (Responsive) |
| Backend | Node.js RESTful API |
| Database | PostgreSQL 18 (instance อิสระ **Ce 306**, port `5434`) + `pg` |
| อื่นๆ | pgAdmin 4, `qrcode`, `promptpay-qr`, Cloudflare Tunnel, VS Code |

---

## 🚀 วิธีติดตั้งและใช้งาน

### 1. โหลดไฟล์
```bash
git clone https://github.com/Phraewa04/Ce306.git
cd Ce306/Miniproject_Wash
npm install
```

### 2. เริ่มฐานข้อมูล
ใช้ cluster อิสระ **Ce 306** (แยกจาก PostgreSQL 17/18) ดับเบิลคลิก `C:\Users\prawa\Ce306PG\start.bat`  
ตรวจสอบว่า port `5434` เปิดอยู่

ค่าเริ่มต้น (แก้ด้วย environment variable ได้):

| ตัวแปร | ค่าเริ่มต้น |
|---|---|
| `PGHOST` | `127.0.0.1` |
| `PGPORT` | `5434` |
| `PGDATABASE` | `mini_project_wash` |
| `PGUSER` | `postgres` |
| `PGPASSWORD` | `postgres` |

ตารางที่จำเป็นถูกสร้างอัตโนมัติตอนเริ่มเซิร์ฟเวอร์

### 3. รันเซิร์ฟเวอร์
```bash
npm start
```
เปิด `http://localhost:3000`

### 4. ตรวจสอบ
```bash
curl http://localhost:3000/api/config
```
ต้องตอบ `{"ok":true,"promptpayConfigured":true,"demoMode":true,...}`

---

## 🔑 รหัสสำหรับทดสอบ

| ผู้ใช้ | ช่องทาง | รหัส |
|---|---|---|
| ลูกบ้าน | ห้อง `101` | `5101` |
| ลูกบ้าน | ห้อง `102 ... 124` / ห้อง `125` | `5102 ... 5124` / **`5205`** |
| แอดมิน | หน้า `/admin.html` | `admin1234` |

มีลูกบ้านทั้งหมด **25 คน** (เพิ่ม `r1025` แพรวา ฤากิจนา ห้อง 125) ชื่อและรหัสไม่ซ้ำกัน

---

## 💳 การชำระเงินแบบจำลอง (DEMO)
ค่าเริ่มต้น `DEMO_MODE=true` → QR **ไม่ใช่ PromptPay จริง**

- แสกนแล้วขึ้นข้อความ: **"ทดสอบเท่านั้น ห้ามโอนเงิน — WASHCONNECT DEMO | จำนวน <x> บาท"**
- ไม่มีวันหมดอายุ
- ระบบยังบันทึก `payment_method`, `paid`, `paid_at` ลงตาราง `bookings`

ใช้ PromptPay จริงได้ด้วย:
```powershell
$env:DEMO_MODE = "false"
npm start
```

---

## 📱 QR ถาวร / Mobile
QR ใน `WASHCONNECT-QR.png` ชี้ไป https://phraewa04.github.io/Ce306/wash/  
หน้านี้ redirect ไปยัง Cloudflare tunnel ปัจจุบัน → **QR ตัวเดิมใช้ได้ตลอด** แม้ restart tunnel

---

## 📁 โครงสร้างไฟล์ที่ส่ง
```
MiniProject_Wash/
├── MiniProject_Phraewa_68111918.pdf   # สไลด์
├── MiniProject_Phraewa_68111918.zip   # ไฟล์ส่งงาน
├── README.md
├── WASHCONNECT-QR.png
├── server.js
├── package.json
├── package-lock.json
├── data/db.json
├── public/
│   ├── index.html
│   ├── admin.html
│   ├── css/style.css
│   └── js/{resident,admin}.js
├── evidence/
│   ├── 01-home.png
│   └── 02-system-evidence.png
└── รูปภาพหรือหลักฐานผลการทำงานของระบบ/
    └── สกรีนช็อต *.png
```
