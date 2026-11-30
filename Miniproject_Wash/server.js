/**
 * WASHCONNECT — เซิร์ฟเวอร์หลักของระบบจองซักผ้าคอนโด
 * ------------------------------------------------------------
 * ทำงานเป็น HTTP server ตัวเดียว (ไม่ใช้ framework) ทำหน้าที่
 *   1) เสิร์ฟไฟล์หน้าเว็บจากโฟลเดอร์ public/ (index.html = หน้าลูกบ้าน, admin.html = หน้าแอดมิน)
 *   2) ให้บริการ REST API ภายใต้ /api/... โดยอ่าน/เขียน PostgreSQL ฐานข้อมูล "mini_project_wash"
 *      บน instance "Ce 306" (ค่าเริ่มต้น 127.0.0.1:5434)
 *
 * สรุป API ทั้งหมด:
 *   POST /api/login/admin        ตรวจรหัสผ่านแอดมิน (ส่งใน header x-admin-password)
 *   POST /api/login/resident     ตรวจเลขห้อง + รหัสเข้าใช้งานของลูกบ้าน
 *   GET  /api/state              สถานะตู้ทั้งหมด + การจองของฉัน (ถ้าเป็นแอดมินได้ pendingChecks/pendingRefunds)
 *   GET  /api/config             ค่าตั้งต้นที่หน้าเว็บใช้ (PromptPay พร้อมไหม, โหมด DEMO, เหรียญที่รับ)
 *   GET  /api/promptpay-qr       สร้าง QR PromptPay ตามจำนวนเงิน (โหมด DEMO จะเป็น QR ข้อความจำลอง)
 *   POST /api/book               ลูกบ้านจองตู้ + เลือกวิธีชำระ (qr = จ่ายแล้ว, coin = จ่ายที่ตู้)
 *   POST /api/cancel             ลูกบ้านยกเลิกการจอง (ถ้าจ่าย QR แล้ว จะตั้งสถานะรอคืนเงิน)
 *   POST /api/admin/machines     เพิ่มตู้ซักผ้า
 *   PUT  /api/admin/machines/:id แก้ชื่อ/ความจุ/ราคา/สถานะตู้ (เปลี่ยนสถานะจะยกเลิกการจองที่ค้างอยู่)
 *   DELETE /api/admin/machines/:id ลบตู้และประวัติการจองของตู้นั้น (กันลบถ้ามีรายการรอคืนเงิน)
 *   POST /api/admin/check        แอดมินกดตรวจสอบหลังซักเสร็จ แล้วตั้งตู้เป็นว่าง
 *   GET  /api/admin/history      ประวัติการใช้งานรายวัน (กรองตามวันที่/ตู้) — ใช้ทั้งตารางประวัติและแดชบอร์ดสรุปในหน้าแอดมิน
 *   GET  /api/admin/residents    ดูรายชื่อลูกบ้านทั้งหมด
 *   POST /api/admin/residents    เพิ่มลูกบ้านใหม่ (id วิ่งต่อจาก r#### ล่าสุด)
 *   DELETE /api/admin/residents/:id ลบลูกบ้าน
 *   POST /api/admin/refund       แอดมินยืนยันว่าโอนเงินคืนลูกบ้านแล้ว
 *
 * วิธีอ่านคอมเมนต์ในไฟล์นี้:
 *   ทุก route จะมีบล็อกอธิบายแยกตามหัวข้อ วัตถุประสงค์ / Request / Response / DB / หมายเหตุ
 *   - GET            = อ่านข้อมูล (ไม่เปลี่ยนแปลง DB)
 *   - POST/PUT/DELETE = เขียนหรือเปลี่ยนแปลงข้อมูลใน DB
 *   - API ฝ่ายแอดมินต้องแนบ header x-admin-password ทุกครั้ง (ตรวจใน isAdmin)
 *   - ถ้าตอบ 4xx แปลว่าเงื่อนไขไม่ผ่าน, 5xx แปลว่าเซิร์ฟเวอร์/DB มีปัญหา
 */

const http = require('http');
const path = require('path');
const { Pool } = require('pg');
const QRCode = require('qrcode');
const generatePromptPayPayload = require('promptpay-qr');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const ADMIN_PASSWORD = 'admin1234';
// PromptPay ของเจ้าของบัญชี: ตั้งผ่าน environment PROMPTPAY_ID (เบอร์มือถือ 10 หลัก หรือเลขบัตรประชาชน 13 หลัก)
// ถ้าไม่ได้ตั้ง หน้าลูกบ้านจะซ่อน QR และให้ชำระด้วยเหรียญที่ตู้แทน
const PROMPTPAY_ID = String(process.env.PROMPTPAY_ID || '0971702257').replace(/[-\s]/g, '');
const PROMPTPAY_NAME = process.env.PROMPTPAY_NAME || 'Wash Condo';
// โหมดสาธิต (default = true): QR เป็นข้อความจำลอง แสกนแล้วขึ้น "ทดสอบเท่านั้น ห้ามโอนเงิน"
// ตั้ง DEMO_MODE=false หากต้องการใช้ PromptPay จริง
const DEMO_MODE = String(process.env.DEMO_MODE || 'true').toLowerCase() !== 'false';
const DEMO_TEXT = 'ทดสอบเท่านั้น ห้ามโอนเงิน — WASHCONNECT DEMO';
const COIN_DENOMS = [5, 10]; // ตู้ซักผ้ารับเหรียญ 5 และ 10 บาท
const PICKUP_WINDOW_MS = 10 * 60 * 1000;   // ลูกบ้านต้องมารับผ้าภายใน 10 นาที
const CHECK_WINDOW_MS = 15 * 60 * 1000;    // แอดมินต้องตรวจสอบและตั้งตู้ว่างภายใน 15 นาที
const CHECK_RETENTION_MS = 60 * 60 * 1000; // หลังจากนี้ระบบปล่อยตู้อัตโนมัติ หากแอดมินยังไม่กดตรวจสอบ

const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5434),
  database: process.env.PGDATABASE || 'mini_project_wash',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'postgres'
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// ปรับโครงสร้างฐานข้อมูลให้รองรับฟีเจอร์ใหม่ (รันอัตโนมาตอนเริ่มเซิร์ฟเวอร์)
// ใช้ ADD COLUMN IF NOT EXISTS จึงรันซ้ำได้ปลอดภัย และไม่กระทบข้อมูลเดิม
const SCHEMA_SQL = [
  'ALTER TABLE machines ADD COLUMN IF NOT EXISTS capacity_kg INTEGER NOT NULL DEFAULT 10',
  'ALTER TABLE machines ADD COLUMN IF NOT EXISTS price INTEGER NOT NULL DEFAULT 30',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price INTEGER',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS verified_at BIGINT',
  "ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'coin'",
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid_at BIGINT',
  // ---- ฟีเจอร์คืนเงินเมื่อลูกบ้านยกเลิกการจองที่ชำระด้วย QR ----
  // refund_status: none = ไม่ต้องคืน, pending = รอแอดมินโอนคืน, refunded = คืนแล้ว
  "ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_status TEXT DEFAULT 'none'",
  // เก็บเบอร์พร้อมเพย์ ณ ตอนยกเลิก เพื่อให้แอดมินเห็นแม้ลูกบ้านถูกลบภายหลัง
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_phone TEXT',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS refund_at BIGINT',
  `UPDATE machines SET price = v.price, capacity_kg = v.cap
     FROM (VALUES ('w1',30,10),('w2',35,10),('w3',40,12),('w4',50,15),('w5',60,20)) AS v(id, price, cap)
    WHERE machines.id = v.id AND machines.price = 30 AND machines.capacity_kg = 10`,
  'UPDATE bookings SET price = COALESCE((SELECT price FROM machines WHERE id = bookings.machine_id), 30) WHERE price IS NULL'
];

async function ensureSchema() {
  for (const sql of SCHEMA_SQL) await pool.query(sql);
  // ข้อมูลเก่า (ตัวอย่าง) ถือว่าตรวจสอบแล้ว ไม่ต้องแจ้งเตือนแอดมินซ้ำ
  await pool.query(
    'UPDATE bookings SET verified = TRUE, verified_at = end_at WHERE finished = TRUE AND verified = FALSE AND end_at < $1',
    [Date.now() - CHECK_WINDOW_MS]
  );
  await pool.query(
    `UPDATE machines SET status = 'available' WHERE status = 'busy'
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.machine_id = machines.id
                      AND b.finished = FALSE AND b.cancelled = FALSE AND b.end_at > $1)`,
    [Date.now()]
  );
}

function q(text, params) {
  return pool.query(text, params).then(r => r.rows);
}

function clampPrice(value) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return 30;
  return Math.min(60, Math.max(30, n)); // ค่าซักอยู่ในช่วง 30–60 บาทเท่านั้น
}

function clampCapacity(value) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return 10;
  return Math.min(50, Math.max(1, n));
}

function mapMachine(r) {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    capacityKg: Number(r.capacity_kg) || 10,
    price: Number(r.price) || 30
  };
}
function mapResident(r) {
  return { id: r.id, name: r.name, room: r.room, phone: r.phone, code: r.code };
}
// แปลงแถวจากตาราง bookings (snake_case) เป็น object ที่ frontend ใช้ (camelCase)
function mapBooking(r) {
  return {
    id: r.id,
    machineId: r.machine_id,
    room: r.room,
    name: r.name,
    startAt: Number(r.start_at),
    endAt: Number(r.end_at),
    finished: !!r.finished,
    cancelled: !!r.cancelled,
    price: Number(r.price) || 30,
    verified: !!r.verified,
    verifiedAt: r.verified_at ? Number(r.verified_at) : null,
    paymentMethod: r.payment_method || 'coin',
    paid: !!r.paid,
    paidAt: r.paid_at ? Number(r.paid_at) : null,
    // สถานะคืนเงิน: none / pending / refunded + เบอร์พร้อมเพย์ที่ใช้คืน
    refundStatus: r.refund_status || 'none',
    refundPhone: r.refund_phone || null,
    refundAt: r.refund_at ? Number(r.refund_at) : null
  };
}

// โหลดข้อมูลทั้งหมดที่ต้องใช้ในคำขอหนึ่งครั้ง (ตู้, ลูกบ้าน, การจอง)
// เรียกทุกครั้งที่เข้า API เพื่อให้ข้อมูลสดใหม่เสมอ
async function loadDb() {
  const [machines, residents, bookings] = await Promise.all([
    q('SELECT id, name, status, capacity_kg, price FROM machines ORDER BY id'),
    q('SELECT id, name, room, phone, code FROM residents ORDER BY room'),
    q('SELECT id, machine_id, room, name, start_at, end_at, finished, cancelled, price, verified, verified_at, payment_method, paid, paid_at, refund_status, refund_phone, refund_at FROM bookings ORDER BY start_at')
  ]);
  return {
    machines: machines.map(mapMachine),
    residents: residents.map(mapResident),
    bookings: bookings.map(mapBooking)
  };
}

function activeBooking(db, machineId) {
  return db.bookings.find(b => b.machineId === machineId && !b.finished && b.endAt > Date.now());
}

// เมื่อหมดเวลาซัก จะ mark ว่าสิ้นสุด แต่ยังไม่ตั้งตู้ว่าง — รอแอดมินตรวจสอบก่อน
async function finishExpired(db) {
  const now = Date.now();
  for (const b of db.bookings) {
    if (!b.finished && b.endAt <= now) {
      await q('UPDATE bookings SET finished = TRUE WHERE id = $1', [b.id]);
      b.finished = true;
    }
    // กันตู้ค้าง: หากแอดมินไม่ตรวจสอบภายใน 60 นาที ระบบปล่อยตู้ให้อัตโนมัติ
    if (b.finished && !b.cancelled && !b.verified && b.endAt + CHECK_RETENTION_MS <= now) {
      const at = b.endAt + CHECK_WINDOW_MS;
      await markVerified(db, b, at);
      const m = db.machines.find(x => x.id === b.machineId);
      if (m && m.status === 'busy') {
        await q('UPDATE machines SET status = $1 WHERE id = $2', ['available', m.id]);
        m.status = 'available';
      }
    }
  }
}

// หาการจองที่ซักเสร็จแล้วแต่แอดมินยังไม่ตรวจ ของตู้นั้น (ภายใน 60 นาที)
function recentCheck(db, machineId) {
  const now = Date.now();
  return [...db.bookings].reverse().find(b =>
    b.machineId === machineId && b.finished && !b.cancelled && !b.verified
    && b.endAt <= now && b.endAt + CHECK_RETENTION_MS > now
  );
}

// รวมรายการ "ซักเสร็จแล้วรอแอดมินตรวจ" ทั้งหมด พร้อม deadline 15 นาที
// ใช้แสดงการ์ดแจ้งเตือนในหน้าแอดมิน
function pendingChecks(db) {
  const now = Date.now();
  return db.bookings
    .filter(b => b.finished && !b.cancelled && !b.verified && b.endAt <= now && b.endAt + CHECK_RETENTION_MS > now)
    .map(b => {
      const m = db.machines.find(x => x.id === b.machineId);
      const deadline = b.endAt + CHECK_WINDOW_MS;
      return {
        bookingId: b.id,
        machineId: b.machineId,
        machineName: m ? m.name : b.machineId,
        room: b.room,
        name: b.name,
        endAt: b.endAt,
        deadline,
        remainMs: Math.max(0, deadline - now),
        overdue: now > deadline
      };
    })
    .sort((a, b) => a.deadline - b.deadline);
}

// บันทึกว่าแอดมินตรวจสอบการซักแล้ว (verified) พร้อมเวลา
async function markVerified(db, booking, at) {
  await q('UPDATE bookings SET verified = TRUE, verified_at = $2 WHERE id = $1', [booking.id, at]);
  booking.verified = true;
  booking.verifiedAt = at;
}

// ส่งคำตอบกลับเป็น JSON พร้อม HTTP status ที่ต้องการ
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// อ่าน body ของคำขอ (รองรับ JSON) แล้วแปลงเป็น object
// ถ้า parse ไม่ได้จะคืน {} เพื่อไม่ให้เซิร์ฟเวอร์ล้ม
function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { resolve({}); }
    });
  });
}

// ค้นหาลูกบ้านจากเลขห้อง + รหัสเข้าใช้งาน (ใช้ตอน login และยืนยันสิทธิ์ก่อนทำรายการ)
function findResident(db, room, code) {
  return db.residents.find(r => r.room === String(room || '').trim() && r.code === String(code || '').trim());
}

// ตรวจสิทธิ์แอดมินจาก header x-admin-password ที่ frontend ส่งมา
function isAdmin(req) {
  return req.headers['x-admin-password'] === ADMIN_PASSWORD;
}

/**
 * handleApi — "router" หลักของระบบ (ไม่ใช้ framework)
 * ทุกคำขอ /api/... จะมาที่ฟังก์ชันนี้
 *   - method = GET/POST/PUT/DELETE
 *   - p      = path เช่น /api/book
 *   - u      = URL object (ใช้อ่าน query string เช่น ?room=101)
 *   - body   = ข้อมูล JSON ที่แนบมา (อ่านจาก readBody)
 * หลักการสำคัญ: เรียก loadDb() ทุกครั้ง เพื่อให้ได้ข้อมูลล่าสุดจาก PostgreSQL เสมอ
 * API ที่เริ่มด้วย /api/admin/ ต้องมี header x-admin-password ผ่าน isAdmin(req)
 */
async function handleApi(req, res, p, u, body) {
  const method = req.method;
  const db = await loadDb();

  /**
   * POST /api/login/admin — ล็อกอินแอดมิน
   * ------------------------------------------------------------------
   * วัตถุประสงค์: ตรวจรหัสผ่านก่อนอนุญาตให้ใช้ API ฝั่งแอดมิน
   * Request : Body JSON -> { "password": "admin1234" }
   * Response: 200 { ok: true }
   *           401 { ok: false, error: "รหัสผ่านแอดมินไม่ถูกต้อง" }
   * DB      : ไม่เขียน/ไม่อ่าน DB (เทียบกับตัวแปร ADMIN_PASSWORD ในโค้ด)
   * หมายเหตุ: หลังล็อกอิน frontend จะเก็บรหัสไว้ใน sessionStorage
   *           แล้วส่งใน header x-admin-password ทุกครั้งที่เรียก /api/admin/*
   */
  if (method === 'POST' && p === '/api/login/admin') {
    if (body.password === ADMIN_PASSWORD) return sendJson(res, 200, { ok: true });
    return sendJson(res, 401, { ok: false, error: 'รหัสผ่านแอดมินไม่ถูกต้อง' });
  }

  /**
   * POST /api/login/resident — ล็อกอินลูกบ้าน
   * ------------------------------------------------------------------
   * วัตถุประสงค์: ตรวจว่าเลขห้อง + รหัสตรงกับตาราง residents หรือไม่
   * Request : Body JSON -> { "room": "101", "code": "5101" }
   * Response: 200 { ok: true, resident: { id: "r1001", name: "...", room: "101" } }
   *           401 { ok: false, error: "ไม่พบข้อมูลนี้ในระบบ..." }
   * DB      : อ่านตาราง residents ผ่าน findResident()
   * หมายเหตุ: response ไม่ส่ง phone/code กลับไปเพื่อความปลอดภัย
   */
  if (method === 'POST' && p === '/api/login/resident') {
    const r = findResident(db, body.room, body.code);
    if (!r) return sendJson(res, 401, { ok: false, error: 'ไม่พบข้อมูลนี้ในระบบ กรุณาตรวจสอบเลขห้องและรหัสอีกครั้ง' });
    return sendJson(res, 200, { ok: true, resident: { id: r.id, name: r.name, room: r.room } });
  }

  /**
   * GET /api/state — หัวใจของหน้าเว็บ (ถูกเรียกทุก 3 วินาที)
   * ------------------------------------------------------------------
   * วัตถุประสงค์: ส่งสถานะปัจจุบันทั้งหมดในคำขอเดียว
   * Request : GET /api/state?room=101&code=5101
   *           - room/code: ถ้าถูกต้องจะได้ myBooking ของห้องนั้นด้วย
   *           - header x-admin-password: ถ้าเป็นแอดมินจะได้ pendingChecks + pendingRefunds เพิ่ม
   * Response: {
   *   machines: [{ id, name, status, capacityKg, price, booking, check }],
   *   myBooking: { id, machineName, startAt, endAt, paid, refundStatus, pickupDeadline } | null,
   *   now: <epoch ms>,
   *   pendingChecks: [...],   // เฉพาะแอดมิน: ตู้ซักเสร็จรอตรวจ
   *   pendingRefunds: [...]   // เฉพาะแอดมิน: รอโอนเงินคืน
   * }
   * DB      : อ่าน machines, residents, bookings + เรียก finishExpired()
   *           (finishExpired อัปเดต booking ที่หมดเวลาให้ finished=true)
   * สถานะตู้: busy > maintenance > checking > available ตามลำดับความสำคัญ
   */
  if (method === 'GET' && p === '/api/state') {
    await finishExpired(db);
    const now = Date.now();
    const machines = db.machines.map(m => {
      const b = activeBooking(db, m.id);
      const check = b ? null : recentCheck(db, m.id);
      let status = m.status;
      if (b) status = 'busy';
      else if (m.status === 'maintenance') status = 'maintenance';
      else if (check) status = 'checking';
      return {
        id: m.id,
        name: m.name,
        status,
        capacityKg: m.capacityKg,
        price: m.price,
        booking: b ? { id: b.id, room: b.room, name: b.name, startAt: b.startAt, endAt: b.endAt, paymentMethod: b.paymentMethod, paid: b.paid } : null,
        check: check ? { bookingId: check.id, room: check.room, name: check.name, endAt: check.endAt, deadline: check.endAt + CHECK_WINDOW_MS } : null
      };
    });
    let myBooking = null;
    const r = findResident(db, u.searchParams.get('room'), u.searchParams.get('code'));
    if (r) {
      const b = db.bookings
        .filter(x => x.room === r.room && !x.cancelled && x.endAt >= now - 10 * 60 * 1000)
        .sort((a, z) => z.endAt - a.endAt)[0];
      if (b) {
        const m = db.machines.find(m => m.id === b.machineId);
        myBooking = {
          id: b.id,
          machineId: b.machineId,
          machineName: m ? m.name : '',
          startAt: b.startAt,
          endAt: b.endAt,
          finished: !!b.finished,
          cancelled: !!b.cancelled,
          price: b.price,
          paymentMethod: b.paymentMethod,
          paid: b.paid,
          refundStatus: b.refundStatus,
          refundPhone: b.refundPhone,
          pickupDeadline: b.endAt + PICKUP_WINDOW_MS
        };
      }
    }
    const result = { machines, myBooking, now };
    if (isAdmin(req)) {
      result.pendingChecks = pendingChecks(db);
      // รายการที่ลูกบ้านยกเลิกหลังจ่าย QR แล้ว แต่แอดมินยังไม่ได้โอนเงินคืน
      result.pendingRefunds = db.bookings
        .filter(b => b.refundStatus === 'pending')
        .map(b => {
          const m = db.machines.find(x => x.id === b.machineId);
          return {
            bookingId: b.id,
            machineId: b.machineId,
            machineName: m ? m.name : b.machineId,
            room: b.room,
            name: b.name,
            phone: b.refundPhone || '',
            price: b.price,
            startAt: b.startAt,
            endAt: b.endAt
          };
        })
        .sort((a, b) => b.endAt - a.endAt);
    }
    return sendJson(res, 200, result);
  }

  /**
   * GET /api/config — ค่าตั้งต้นที่หน้าลูกบ้านใช้ตัดสินใจแสดง UI
   * ------------------------------------------------------------------
   * วัตถุประสงค์: บอกหน้าเว็บว่ามี PromptPay หรือไม่, เป็นโหมด DEMO หรือไม่
   * Request : GET /api/config (ไม่ต้องล็อกอิน ไม่มี parameter)
   * Response: {
   *   ok: true,
   *   promptpayConfigured: true,   // จาก PROMPTPAY_ID
   *   demoMode: true,              // ถ้า true = QR จำลอง ห้ามโอนจริง
   *   merchantName: "Wash Condo",
   *   coins: [5, 10]
   * }
   * DB      : ไม่แตะ DB (อ่านจาก environment variable)
   * หมายเหตุ: ตั้งใจ ไม่ส่งเลข PromptPay กลับไปหาฝั่งลูกบ้านโดยตรง
   */
  if (method === 'GET' && p === '/api/config') {
    return sendJson(res, 200, {
      ok: true,
      promptpayConfigured: !!PROMPTPAY_ID,
      demoMode: DEMO_MODE,
      merchantName: PROMPTPAY_NAME,
      coins: COIN_DENOMS
    });
  }

  /**
   * GET /api/promptpay-qr — สร้าง QR สำหรับชำระค่าซัก
   * ------------------------------------------------------------------
   * วัตถุประสงค์: คืน QR แบบมีจำนวนเงิน ให้ลูกบ้านสแกนจ่ายเอง
   * Request : GET /api/promptpay-qr?amount=30
   *           amount ถูก clamp ให้อยู่ในช่วง 30–60 บาท (clampPrice)
   * Response: 200 { ok: true, qr: "data:image/png;base64,...", amount, demo, message }
   *           400 { ok: false, error: "ยังไม่ได้ตั้งค่า PromptPay..." }
   * DB      : ไม่แตะ DB
   * โหมด:
   *   - DEMO_MODE=true  → payload เป็นข้อความ "ทดสอบเท่านั้น ห้ามโอนเงิน" + จำนวนเงิน
   *                       (ไม่ฝังวันเวลา → QR ไม่มีวันหมดอายุ)
   *   - DEMO_MODE=false → สร้าง payload PromptPay จริงด้วย generatePromptPayPayload
   * หมายเหตุ: ระบบไม่ได้ตรวจสอบยอดกับธนาคาร — ลูกบ้านกดยืนยันเองในหน้าเว็บ
   */
  if (method === 'GET' && p === '/api/promptpay-qr') {
    if (!PROMPTPAY_ID) {
      return sendJson(res, 400, { ok: false, error: 'ยังไม่ได้ตั้งค่า PromptPay กรุณาชำระด้วยเหรียญที่ตู้' });
    }
    const amount = clampPrice(u.searchParams.get('amount'));
    // QR จำลอง: ไม่ฝังวันเวลา → ไม่มีวันหมดอายุ แสกนเมื่อไหร่ก็ขึ้นข้อความเดิม
    const payload = DEMO_MODE
      ? `${DEMO_TEXT} | จำนวน ${amount} บาท`
      : generatePromptPayPayload(PROMPTPAY_ID, { amount });
    const qr = await QRCode.toDataURL(payload, {
      width: 320,
      margin: 4,
      color: { dark: '#0f172a', light: '#ffffff' }
    });
    return sendJson(res, 200, {
      ok: true,
      qr,
      amount,
      demo: DEMO_MODE,
      message: DEMO_MODE ? DEMO_TEXT : undefined
    });
  }

  /**
   * POST /api/book — ลูกบ้านจองตู้ซักผ้า (API ที่เขียนข้อมูลหลักของระบบ)
   * ------------------------------------------------------------------
   * วัตถุประสงค์: สร้างการจองใหม่ + เปลี่ยนสถานะตู้เป็น busy
   * Request : Body JSON -> {
   *   machineId: "w1", room: "101", code: "5101",
   *   minutes: 60, paymentMethod: "qr" | "coin"
   * }
   * เงื่อนไขที่ตรวจ (ถ้าไม่ผ่านตอบ 400/401/404):
   *   - room+code ต้องตรงกับตาราง residents
   *   - ตู้ต้องมีอยู่ และ status ต้องเป็น available
   *   - ตู้ต้องไม่มี booking ที่ค้างอยู่ (activeBooking)
   *   - ห้องนี้ต้องไม่มีรายการจองที่ยังไม่จบ
   *   - ถ้าเลือก qr แต่ไม่ได้ตั้ง PROMPTPAY_ID → ปฏิเสธ
   * Response: 200 { ok: true, booking: {...} }
   * DB      : INSERT ลง bookings (id = "b"+epoch)
   *           UPDATE machines SET status='busy'
   * หมายเหตุ: paymentMethod='qr' → paid=true ทันที (ยืนยันโดยลูกบ้าน)
   *           paymentMethod='coin' → paid=false รอจ่ายที่ตู้
   */
  if (method === 'POST' && p === '/api/book') {
    await finishExpired(db);
    const r = findResident(db, body.room, body.code);
    if (!r) return sendJson(res, 401, { ok: false, error: 'กรุณาเข้าสู่ระบบอีกครั้ง' });
    const m = db.machines.find(m => m.id === body.machineId);
    if (!m) return sendJson(res, 404, { ok: false, error: 'ไม่พบตู้ซักผ้านี้' });
    if (activeBooking(db, m.id)) return sendJson(res, 400, { ok: false, error: 'ตู้นี้มีผู้ใช้งานอยู่' });
    if (m.status !== 'available') return sendJson(res, 400, { ok: false, error: 'ตู้นี้ยังรอแอดมินตรวจสอบหรือไม่พร้อมใช้งาน' });
    const mine = db.bookings.find(b => !b.finished && b.room === r.room && b.endAt > Date.now());
    if (mine) return sendJson(res, 400, { ok: false, error: 'คุณมีรายการจองที่ยังไม่จบ ไม่สามารถจองเพิ่มได้' });
    const minutes = Math.min(180, Math.max(10, parseInt(body.minutes, 10) || 60));
    const paymentMethod = body.paymentMethod === 'qr' ? 'qr' : 'coin';
    if (paymentMethod === 'qr' && !PROMPTPAY_ID) {
      return sendJson(res, 400, { ok: false, error: 'ยังไม่ได้ตั้งค่า PromptPay กรุณาเลือกชำระด้วยเหรียญที่ตู้' });
    }
    // QR = ผู้ใช้สแกนจ่ายแล้วกดยืนยันเอง (ระบบไม่ได้ตรวจสอบกับธนาคาร)
    // เหรียญ = จ่ายที่ตู้ภายหลัง สถานะยังไม่จ่ายจนกว่าแอดมินจะตรวจ
    const paid = paymentMethod === 'qr';
    const now = Date.now();
    const booking = {
      id: 'b' + now,
      machineId: m.id,
      room: r.room,
      name: r.name,
      startAt: now,
      endAt: now + minutes * 60000,
      finished: false,
      cancelled: false,
      price: m.price,
      verified: false,
      verifiedAt: null,
      paymentMethod,
      paid,
      paidAt: paid ? now : null,
      // การจองใหม่ยังไม่มีเรื่องคืนเงิน (จะถูกตั้งเป็น pending ตอนยกเลิกถ้าจ่าย QR)
      refundStatus: 'none',
      refundPhone: null,
      refundAt: null
    };
    await q(
      `INSERT INTO bookings (id, machine_id, room, name, start_at, end_at, finished, cancelled, price, verified, payment_method, paid, paid_at, refund_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [booking.id, booking.machineId, booking.room, booking.name, booking.startAt, booking.endAt, booking.finished, booking.cancelled, booking.price, booking.verified, booking.paymentMethod, booking.paid, booking.paidAt, booking.refundStatus]
    );
    await q('UPDATE machines SET status = $1 WHERE id = $2', ['busy', m.id]);
    db.bookings.push(booking);
    m.status = 'busy';
    return sendJson(res, 200, { ok: true, booking });
  }

  /**
   * POST /api/cancel — ลูกบ้านยกเลิกการจอง
   * ------------------------------------------------------------------
   * วัตถุประสงค์: ยกเลิก booking ที่ยังไม่ finished และคืนตู้กลับเป็นว่าง
   * Request : Body JSON -> { room: "101", code: "5101", bookingId: "b179..." }
   * Response: 200 {
   *   ok: true,
   *   refund: { required: true, amount: 50, phone: "081...", method: "promptpay" }
   *           หรือ { required: false }  // กรณีจ่ายเหรียญ/ยังไม่ได้จ่าย
   * }
   *           401 ถ้า room/code ไม่ถูก, 404 ถ้าไม่พบ booking
   * DB      : UPDATE bookings SET finished=true, cancelled=true,
   *                                refund_status='pending'|'none', refund_phone=...
   *           UPDATE machines SET status='available'
   * ตรรกะคืนเงิน: เฉพาะ paymentMethod='qr' AND paid=true เท่านั้น
   * หน้าเว็บนำ refund ไปแสดงข้อความแจ้งโอนคืนผ่าน PromptPay ให้ลูกบ้านเห็น
   */
  if (method === 'POST' && p === '/api/cancel') {
    const r = findResident(db, body.room, body.code);
    if (!r) return sendJson(res, 401, { ok: false, error: 'กรุณาเข้าสู่ระบบอีกครั้ง' });
    const b = db.bookings.find(x => x.id === body.bookingId && x.room === r.room && !x.finished);
    if (!b) return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการจองนี้' });

    // ต้องคืนเงินเฉพาะกรณีที่จ่ายผ่าน QR และระบบถือว่าจ่ายแล้ว
    const refundRequired = b.paymentMethod === 'qr' && b.paid;
    const refundStatus = refundRequired ? 'pending' : 'none';
    const refundPhone = refundRequired ? (r.phone || '') : null;

    await q(
      'UPDATE bookings SET finished = TRUE, cancelled = TRUE, refund_status = $2, refund_phone = $3 WHERE id = $1',
      [b.id, refundStatus, refundPhone]
    );
    b.finished = true;
    b.cancelled = true;
    b.refundStatus = refundStatus;
    b.refundPhone = refundPhone;

    const m = db.machines.find(m => m.id === b.machineId);
    if (m && m.status === 'busy') {
      await q('UPDATE machines SET status = $1 WHERE id = $2', ['available', m.id]);
      m.status = 'available';
    }

    return sendJson(res, 200, {
      ok: true,
      refund: refundRequired
        ? { required: true, amount: b.price, phone: refundPhone, method: 'promptpay' }
        : { required: false }
    });
  }

  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: 'ไม่ได้รับอนุญาต' });

    /**
     * POST /api/admin/machines — เพิ่มตู้ซักผ้าใหม่
     * ------------------------------------------------------------------
     * วัตถุประสงค์: เพิ่มตู้ + กำหนดความจุ/ราคาเริ่มต้น
     * Request : Header x-admin-password + Body {
     *   name: "ตู้ซักผ้า 6", capacityKg: 10, price: 30
     * }
     * Response: 200 { ok: true, machine: { id: "w...", name, status:"available", ... } }
     *           400 ถ้าไม่กรอกชื่อ
     * DB      : INSERT ลง machines
     * หมายเหตุ: clampCapacity อยู่ในช่วง 1–50 กก., clampPrice อยู่ในช่วง 30–60 บาท
     */
    if (method === 'POST' && p === '/api/admin/machines') {
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { ok: false, error: 'กรุณากรอกชื่อตู้ซักผ้า' });
      const machine = {
        id: 'w' + Date.now(),
        name,
        status: 'available',
        capacityKg: clampCapacity(body.capacityKg),
        price: clampPrice(body.price)
      };
      await q('INSERT INTO machines (id, name, status, capacity_kg, price) VALUES ($1,$2,$3,$4,$5)',
        [machine.id, machine.name, machine.status, machine.capacityKg, machine.price]);
      db.machines.push(machine);
      return sendJson(res, 200, { ok: true, machine });
    }

    /**
     * PUT/DELETE /api/admin/machines/:id — แก้ไขหรือลบตู้ซักผ้า
     * ------------------------------------------------------------------
     * PUT  /api/admin/machines/w1
     *   Body ที่รองรับ (ส่งอันไหนก็อัปเดตอันนั้น):
     *     name       -> เปลี่ยนชื่อตู้
     *     capacityKg -> เปลี่ยนความจุ (clamp 1–50)
     *     price      -> เปลี่ยนราคา (clamp 30–60)
     *     status     -> 'available' | 'busy' | 'maintenance'
     *   ผลข้างเคียงสำคัญ:
     *     - เปลี่ยนจาก busy เป็น status อื่น → ยกเลิก booking ที่ค้างในตู้นั้น
     *       (ถ้าจ่าย QR แล้วจะตั้ง refund_status='pending' ให้แอดมินคืนเงินด้วย)
     *     - ตั้งเป็น 'available' → mark verified bookings ที่รอตรวจให้เสร็จ
     *   หมายเหตุ: ห้ามตั้ง 'busy' เองถ้าไม่มี booking จริง (ตอบ 400)
     * DELETE /api/admin/machines/w1
     *   - ลบ booking ของตู้นั้น + ลบตู้
     *   - ปฏิเสธถ้ามีรายการรอคืนเงิน (ต้องยืนยันคืนเงินก่อน)
     */
    let match = p.match(/^\/api\/admin\/machines\/([^/]+)$/);
    if (match) {
      const m = db.machines.find(x => x.id === match[1]);
      if (!m) return sendJson(res, 404, { ok: false, error: 'ไม่พบตู้ซักผ้านี้' });
      if (method === 'PUT') {
        // 1) เปลี่ยนชื่อตู้
        if (body.name) {
          const name = String(body.name).trim();
          await q('UPDATE machines SET name = $1 WHERE id = $2', [name, m.id]);
          m.name = name;
        }
        // 2) เปลี่ยนความจุ (ต้องอยู่ในช่วง 1–50 กก.)
        if (body.capacityKg !== undefined) {
          const cap = clampCapacity(body.capacityKg);
          await q('UPDATE machines SET capacity_kg = $1 WHERE id = $2', [cap, m.id]);
          m.capacityKg = cap;
        }
        // 3) เปลี่ยนราคา (ต้องอยู่ในช่วง 30–60 บาท)
        if (body.price !== undefined) {
          const price = clampPrice(body.price);
          await q('UPDATE machines SET price = $1 WHERE id = $2', [price, m.id]);
          m.price = price;
        }
        // 4) เปลี่ยนสถานะตู้ + จัดการ booking ที่เกี่ยวข้อง
        if (['available', 'busy', 'maintenance'].includes(body.status)) {
          if (body.status === 'busy' && !activeBooking(db, m.id)) {
            return sendJson(res, 400, { ok: false, error: 'ตู้จะแสดงเป็น "กำลังใช้งาน" เมื่อมีรายการจองเท่านั้น' });
          }
          await q('UPDATE machines SET status = $1 WHERE id = $2', [body.status, m.id]);
          m.status = body.status;
          if (body.status !== 'busy') {
            const affected = db.bookings.filter(b => b.machineId === m.id && !b.finished);
            for (const b of affected) {
              // การจองที่ถูกยกเลิกเพราะแอดมินเปลี่ยนสถานะตู้ ก็ต้องคืนเงินถ้าจ่าย QR แล้ว
              const refundRequired = b.paymentMethod === 'qr' && b.paid;
              const refundStatus = refundRequired ? 'pending' : 'none';
              const resident = db.residents.find(x => x.room === b.room);
              const refundPhone = refundRequired ? (resident ? (resident.phone || '') : '') : null;
              await q(
                'UPDATE bookings SET finished = TRUE, cancelled = TRUE, refund_status = $2, refund_phone = $3 WHERE id = $1',
                [b.id, refundStatus, refundPhone]
              );
              b.finished = true;
              b.cancelled = true;
              b.refundStatus = refundStatus;
              b.refundPhone = refundPhone;
            }
          }
          if (body.status === 'available') {
            const at = Date.now();
            const pending = db.bookings.filter(b => b.machineId === m.id && b.finished && !b.cancelled && !b.verified);
            for (const b of pending) await markVerified(db, b, at);
          }
        }
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        // กันลบตู้ที่มีรายการรอคืนเงิน เพราะการลบจะทำให้ประวัติ/เบอร์ที่ต้องคืนหายไป
        const hasPendingRefund = db.bookings.some(b => b.machineId === m.id && b.refundStatus === 'pending');
        if (hasPendingRefund) {
          return sendJson(res, 400, { ok: false, error: 'ตู้นี้มีรายการรอคืนเงิน กรุณายืนยันคืนเงินให้เสร็จก่อนลบตู้' });
        }
        await q('DELETE FROM bookings WHERE machine_id = $1', [m.id]);
        await q('DELETE FROM machines WHERE id = $1', [m.id]);
        db.machines = db.machines.filter(x => x.id !== m.id);
        db.bookings = db.bookings.filter(x => x.machineId !== m.id);
        return sendJson(res, 200, { ok: true });
      }
    }

    /**
     * POST /api/admin/check — แอดมินตรวจสอบตู้หลังซักเสร็จ
     * ------------------------------------------------------------------
     * วัตถุประสงค์: ยืนยันว่าซักเสร็จเรียบร้อย แล้วปล่อยตู้ให้คนอื่นจองได้
     * Request : Header x-admin-password + Body { bookingId: "b179..." }
     * Response: 200 { ok: true }
     *           404 ถ้าไม่พบ booking (หรือถูกยกเลิกไปแล้ว)
     * DB      : UPDATE bookings SET verified=true, verified_at=<epoch>
     *           UPDATE machines SET status='available'
     * หมายเหตุ: ระบบจะตรวจอัตโนมัติให้ภายใน 60 นาที
     *           (CHECK_RETENTION_MS) แม้แอดมินยังไม่กด
     */
    if (method === 'POST' && p === '/api/admin/check') {
      const b = db.bookings.find(x => x.id === body.bookingId && !x.cancelled);
      if (!b) return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการซักนี้' });
      const at = Date.now();
      await markVerified(db, b, at);
      const m = db.machines.find(x => x.id === b.machineId);
      if (m) {
        await q('UPDATE machines SET status = $1 WHERE id = $2', ['available', m.id]);
        m.status = 'available';
      }
      return sendJson(res, 200, { ok: true });
    }

    /**
     * POST /api/admin/refund — ยืนยันการโอนเงินคืน (ฟีเจอร์ใหม่)
     * ------------------------------------------------------------------
     * วัตถุประสงค์: ปิดรายการรอคืนเงิน หลังแอดมินโอนผ่าน PromptPay ให้ลูกบ้านแล้ว
     * Request : Header x-admin-password + Body { bookingId: "b179..." }
     * Response: 200 { ok: true, refundedAt: <epoch ms> }
     *           404 ถ้าไม่พบ booking
     *           400 ถ้า refund_status ไม่ใช่ 'pending' (เช่น คืนไปแล้ว)
     * DB      : UPDATE bookings SET refund_status='refunded', refund_at=<epoch>
     * ที่มา: ถูกสร้างโดย /api/cancel เมื่อลูกบ้านยกเลิกการจองที่จ่าย QR
     * หน้าแอดมิน: การ์ด "รายการรอคืนเงิน" จะเรียก API นี้เมื่อกดปุ่มยืนยัน
     */
    if (method === 'POST' && p === '/api/admin/refund') {
      const b = db.bookings.find(x => x.id === body.bookingId);
      if (!b) return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการจองนี้' });
      if (b.refundStatus !== 'pending') {
        return sendJson(res, 400, { ok: false, error: 'รายการนี้ไม่ได้อยู่ในสถานะรอคืนเงิน' });
      }
      const at = Date.now();
      await q("UPDATE bookings SET refund_status = 'refunded', refund_at = $2 WHERE id = $1", [b.id, at]);
      b.refundStatus = 'refunded';
      b.refundAt = at;
      return sendJson(res, 200, { ok: true, refundedAt: at });
    }

    /**
     * GET /api/admin/history — ประวัติ/รายงานการใช้งานรายวัน (แดชบอร์ดใช้ตัวนี้)
     * ------------------------------------------------------------------
     * วัตถุประสงค์: สรุปการใช้งานของวันที่เลือก แยกตามตู้
     * Request : GET /api/admin/history?date=2026-11-30&machineId=w1&tz=420
     *   - date      : จำเป็น ต้องรูปแบบ YYYY-MM-DD (ไม่งั้น 400)
     *   - machineId : ไม่บังคับ กรองเฉพาะตู้ใดตู้หนึ่ง (ไม่ส่ง = ทุกตู้)
     *   - tz        : offset นาทีจาก UTC (ประเทศไทย = 420) ใช้คำนวณขอบเขตวัน
     * Response: {
     *   ok: true, date,
     *   items: [{ id, machineName, room, name, startAt, endAt, minutes,
     *              price, paymentMethod, paid, refundStatus, ... }],
     *   summary: {
     *     count,          // จำนวนครั้งที่ใช้งานจริง (ไม่นับที่ยกเลิก)
     *     cancelled,      // จำนวนครั้งที่ยกเลิก
     *     income,         // รายได้รวม (เฉพาะที่ไม่ยกเลิก)
     *     pendingRefunds, // จำนวนรายการรอคืนเงิน
     *     byMachine: [{ id, name, count, income }]
     *   }
     * }
     * DB      : SELECT bookings LEFT JOIN machines (ไม่เขียน/ไม่แก้ข้อมูล)
     * หน้าแอดมิน: ใช้ทั้งตารางประวัติ และการ์ดแดชบอร์ด → ข้อมูลเลยตรงกับ pgAdmin
     */
    if (method === 'GET' && p === '/api/admin/history') {
      const date = String(u.searchParams.get('date') || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(res, 400, { ok: false, error: 'วันที่ไม่ถูกต้อง' });
      const tz = Number(u.searchParams.get('tz') || 0); // นาทีห่างจาก UTC (ไทย = 420)
      const start = Date.parse(date + 'T00:00:00Z') - (Number.isFinite(tz) ? tz : 0) * 60000;
      const end = start + 86400000;
      const machineId = String(u.searchParams.get('machineId') || '').trim();
      let sql = `SELECT b.id, b.machine_id, b.room, b.name, b.start_at, b.end_at,
                        b.finished, b.cancelled, b.verified, b.price, b.payment_method, b.paid,
                        b.refund_status, b.refund_phone, m.name AS machine_name
                   FROM bookings b
                   LEFT JOIN machines m ON m.id = b.machine_id
                  WHERE b.start_at >= $1 AND b.start_at < $2`;
      const params = [start, end];
      if (machineId) {
        sql += ' AND b.machine_id = $3';
        params.push(machineId);
      }
      sql += ' ORDER BY b.start_at DESC';
      const rows = await q(sql, params);
      const items = rows.map(r => ({
        id: r.id,
        machineId: r.machine_id,
        machineName: r.machine_name || r.machine_id,
        room: r.room,
        name: r.name,
        residentName: r.name,
        startAt: Number(r.start_at),
        endAt: Number(r.end_at),
        minutes: Math.round((Number(r.end_at) - Number(r.start_at)) / 60000),
        finished: !!r.finished,
        cancelled: !!r.cancelled,
        verified: !!r.verified,
        price: Number(r.price) || 30,
        paymentMethod: r.payment_method || 'coin',
        paid: !!r.paid,
        refundStatus: r.refund_status || 'none',
        refundPhone: r.refund_phone || null
      }));
      const valid = items.filter(x => !x.cancelled);
      const byMachine = {};
      for (const x of valid) {
        if (!byMachine[x.machineId]) byMachine[x.machineId] = { id: x.machineId, name: x.machineName, count: 0, income: 0 };
        byMachine[x.machineId].count += 1;
        byMachine[x.machineId].income += x.price;
      }
      return sendJson(res, 200, {
        ok: true,
        date,
        items,
        summary: {
          count: valid.length,
          cancelled: items.length - valid.length,
          income: valid.reduce((s, x) => s + x.price, 0),
          pendingRefunds: items.filter(x => x.refundStatus === 'pending').length,
          byMachine: Object.values(byMachine)
        }
      });
    }

    /**
     * GET /api/admin/residents — ดูรายชื่อลูกบ้านทั้งหมด
     * ------------------------------------------------------------------
     * วัตถุประสงค์: แสดงตาราง "รายชื่อลูกบ้านในคอนโด" ในหน้าแอดมิน
     * Request : Header x-admin-password (ไม่มี body/query)
     * Response: 200 { ok: true, residents: [{ id, name, room, phone, code }] }
     * DB      : SELECT residents ORDER BY room
     * หมายเหตุ: ส่ง phone/code กลับได้เพราะฝั่งนี้เป็นแอดมินเท่านั้น
     */
    if (method === 'GET' && p === '/api/admin/residents') {
      return sendJson(res, 200, { ok: true, residents: db.residents });
    }

    /**
     * POST /api/admin/residents — เพิ่มลูกบ้านใหม่
     * ------------------------------------------------------------------
     * วัตถุประสงค์: ลงทะเบียนห้องใหม่ให้ล็อกอินใช้งานได้
     * Request : Header x-admin-password + Body {
     *   name: "แพรวา ฤากิจนา", room: "125", phone: "0919954120", code: "5205"
     * }
     * Response: 200 { ok: true, resident: { id: "r1026", name, room, phone, code } }
     *           400 ถ้าขาดชื่อ/ห้อง/รหัส หรือห้อง/รหัสซ้ำกับที่มีอยู่
     * DB      : INSERT ลง residents
     * หมายเหตุ: id วิ่งต่อจากเลข r#### สูงสุดที่มีอยู่ (r1025 → r1026)
     *           ไม่ใช้ Date.now() แล้ว เพื่อให้เรียงลำดับง่ายใน pgAdmin
     */
    if (method === 'POST' && p === '/api/admin/residents') {
      const name = String(body.name || '').trim();
      const room = String(body.room || '').trim();
      const phone = String(body.phone || '').trim();
      const code = String(body.code || '').trim();
      if (!name || !room || !code) return sendJson(res, 400, { ok: false, error: 'กรุณากรอกชื่อ เลขห้อง และรหัสเข้าใช้งานให้ครบ' });
      if (db.residents.some(r => r.room === room)) return sendJson(res, 400, { ok: false, error: 'ห้องนี้มีอยู่ในระบบแล้ว' });
      if (db.residents.some(r => r.code === code)) return sendJson(res, 400, { ok: false, error: 'รหัสนี้มีอยู่ในระบบแล้ว' });
      const maxNum = db.residents.reduce((max, r) => {
        const m = String(r.id || '').match(/^r(\d+)$/);
        return m ? Math.max(max, parseInt(m[1], 10)) : max;
      }, 1000);
      const resident = { id: 'r' + (maxNum + 1), name, room, phone, code };
      await q('INSERT INTO residents (id, name, room, phone, code) VALUES ($1,$2,$3,$4,$5)',
        [resident.id, resident.name, resident.room, resident.phone, resident.code]);
      db.residents.push(resident);
      return sendJson(res, 200, { ok: true, resident });
    }

    /**
     * DELETE /api/admin/residents/:id — ลบลูกบ้านออกจากระบบ
     * ------------------------------------------------------------------
     * วัตถุประสงค์: ถอดสิทธิ์ล็อกอินของห้องนั้นออก
     * Request : DELETE /api/admin/residents/r1026 + Header x-admin-password
     * Response: 200 { ok: true }
     * DB      : DELETE FROM residents WHERE id = $1
     * หมายเหตุ: ถ้าลบลูกบ้านที่มี booking อยู่ ประวัติการจองยังอยู่ในตาราง bookings
     *           (bookings เก็บ room/name แยกต่างหาก ไม่ได้ FK มาที่ residents)
     */
    match = p.match(/^\/api\/admin\/residents\/([^/]+)$/);
    if (match && method === 'DELETE') {
      await q('DELETE FROM residents WHERE id = $1', [match[1]]);
      db.residents = db.residents.filter(r => r.id !== match[1]);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { ok: false, error: 'ไม่พบเส้นทาง API' });
  }

  return sendJson(res, 404, { ok: false, error: 'ไม่พบเส้นทาง API' });
}

function serveStatic(req, res, p) {
  if (p === '/') p = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(p));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  const fs = require('fs');
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    if (p.startsWith('/api/')) {
      const body = await readBody(req);
      return await handleApi(req, res, p, u, body);
    }
    return serveStatic(req, res, p);
  } catch (e) {
    console.error('API error:', e);
    sendJson(res, 500, { ok: false, error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์: ' + e.message });
  }
});

function start(port) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE') {
      console.log('พอร์ต ' + port + ' ถูกใช้งานอยู่ กำลังสลับไปพอร์ต ' + (port + 1));
      start(port + 1);
    } else {
      throw err;
    }
  });
  server.listen(port, () => {
    console.log('ระบบจองซักผ้าคอนโด (PostgreSQL: Ce 306 @ 127.0.0.1:5434) ทำงานที่ http://localhost:' + port);
  });
}

ensureSchema()
  .then(() => start(PORT))
  .catch(e => {
    console.error('เตรียมฐานข้อมูลไม่สำเร็จ:', e.message);
    start(PORT);
  });
