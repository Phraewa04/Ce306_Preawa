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
const SCHEMA_SQL = [
  'ALTER TABLE machines ADD COLUMN IF NOT EXISTS capacity_kg INTEGER NOT NULL DEFAULT 10',
  'ALTER TABLE machines ADD COLUMN IF NOT EXISTS price INTEGER NOT NULL DEFAULT 30',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price INTEGER',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS verified_at BIGINT',
  "ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'coin'",
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid_at BIGINT',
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
    paidAt: r.paid_at ? Number(r.paid_at) : null
  };
}

async function loadDb() {
  const [machines, residents, bookings] = await Promise.all([
    q('SELECT id, name, status, capacity_kg, price FROM machines ORDER BY id'),
    q('SELECT id, name, room, phone, code FROM residents ORDER BY room'),
    q('SELECT id, machine_id, room, name, start_at, end_at, finished, cancelled, price, verified, verified_at, payment_method, paid, paid_at FROM bookings ORDER BY start_at')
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

function recentCheck(db, machineId) {
  const now = Date.now();
  return [...db.bookings].reverse().find(b =>
    b.machineId === machineId && b.finished && !b.cancelled && !b.verified
    && b.endAt <= now && b.endAt + CHECK_RETENTION_MS > now
  );
}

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

async function markVerified(db, booking, at) {
  await q('UPDATE bookings SET verified = TRUE, verified_at = $2 WHERE id = $1', [booking.id, at]);
  booking.verified = true;
  booking.verifiedAt = at;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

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

function findResident(db, room, code) {
  return db.residents.find(r => r.room === String(room || '').trim() && r.code === String(code || '').trim());
}

function isAdmin(req) {
  return req.headers['x-admin-password'] === ADMIN_PASSWORD;
}

async function handleApi(req, res, p, u, body) {
  const method = req.method;
  const db = await loadDb();

  if (method === 'POST' && p === '/api/login/admin') {
    if (body.password === ADMIN_PASSWORD) return sendJson(res, 200, { ok: true });
    return sendJson(res, 401, { ok: false, error: 'รหัสผ่านแอดมินไม่ถูกต้อง' });
  }

  if (method === 'POST' && p === '/api/login/resident') {
    const r = findResident(db, body.room, body.code);
    if (!r) return sendJson(res, 401, { ok: false, error: 'ไม่พบข้อมูลนี้ในระบบ กรุณาตรวจสอบเลขห้องและรหัสอีกครั้ง' });
    return sendJson(res, 200, { ok: true, resident: { id: r.id, name: r.name, room: r.room } });
  }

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
          pickupDeadline: b.endAt + PICKUP_WINDOW_MS
        };
      }
    }
    const result = { machines, myBooking, now };
    if (isAdmin(req)) result.pendingChecks = pendingChecks(db);
    return sendJson(res, 200, result);
  }

  // ข้อมูลที่หน้าลูกบ้านใช้แสดงวิธีชำระ (ไม่เปิดเผยเลข PromptPay)
  if (method === 'GET' && p === '/api/config') {
    return sendJson(res, 200, {
      ok: true,
      promptpayConfigured: !!PROMPTPAY_ID,
      demoMode: DEMO_MODE,
      merchantName: PROMPTPAY_NAME,
      coins: COIN_DENOMS
    });
  }

  // QR PromptPay แบบมีจำนวนเงิน — ฝั่งลูกบ้านสแกนแล้วกดยืนยันเอง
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
      paidAt: paid ? now : null
    };
    await q(
      `INSERT INTO bookings (id, machine_id, room, name, start_at, end_at, finished, cancelled, price, verified, payment_method, paid, paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [booking.id, booking.machineId, booking.room, booking.name, booking.startAt, booking.endAt, booking.finished, booking.cancelled, booking.price, booking.verified, booking.paymentMethod, booking.paid, booking.paidAt]
    );
    await q('UPDATE machines SET status = $1 WHERE id = $2', ['busy', m.id]);
    db.bookings.push(booking);
    m.status = 'busy';
    return sendJson(res, 200, { ok: true, booking });
  }

  if (method === 'POST' && p === '/api/cancel') {
    const r = findResident(db, body.room, body.code);
    if (!r) return sendJson(res, 401, { ok: false, error: 'กรุณาเข้าสู่ระบบอีกครั้ง' });
    const b = db.bookings.find(x => x.id === body.bookingId && x.room === r.room && !x.finished);
    if (!b) return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการจองนี้' });
    await q('UPDATE bookings SET finished = TRUE, cancelled = TRUE WHERE id = $1', [b.id]);
    b.finished = true;
    b.cancelled = true;
    const m = db.machines.find(m => m.id === b.machineId);
    if (m && m.status === 'busy') {
      await q('UPDATE machines SET status = $1 WHERE id = $2', ['available', m.id]);
      m.status = 'available';
    }
    return sendJson(res, 200, { ok: true });
  }

  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: 'ไม่ได้รับอนุญาต' });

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

    let match = p.match(/^\/api\/admin\/machines\/([^/]+)$/);
    if (match) {
      const m = db.machines.find(x => x.id === match[1]);
      if (!m) return sendJson(res, 404, { ok: false, error: 'ไม่พบตู้ซักผ้านี้' });
      if (method === 'PUT') {
        if (body.name) {
          const name = String(body.name).trim();
          await q('UPDATE machines SET name = $1 WHERE id = $2', [name, m.id]);
          m.name = name;
        }
        if (body.capacityKg !== undefined) {
          const cap = clampCapacity(body.capacityKg);
          await q('UPDATE machines SET capacity_kg = $1 WHERE id = $2', [cap, m.id]);
          m.capacityKg = cap;
        }
        if (body.price !== undefined) {
          const price = clampPrice(body.price);
          await q('UPDATE machines SET price = $1 WHERE id = $2', [price, m.id]);
          m.price = price;
        }
        if (['available', 'busy', 'maintenance'].includes(body.status)) {
          if (body.status === 'busy' && !activeBooking(db, m.id)) {
            return sendJson(res, 400, { ok: false, error: 'ตู้จะแสดงเป็น "กำลังใช้งาน" เมื่อมีรายการจองเท่านั้น' });
          }
          await q('UPDATE machines SET status = $1 WHERE id = $2', [body.status, m.id]);
          m.status = body.status;
          if (body.status !== 'busy') {
            const affected = db.bookings.filter(b => b.machineId === m.id && !b.finished);
            for (const b of affected) {
              await q('UPDATE bookings SET finished = TRUE, cancelled = TRUE WHERE id = $1', [b.id]);
              b.finished = true;
              b.cancelled = true;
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
        await q('DELETE FROM bookings WHERE machine_id = $1', [m.id]);
        await q('DELETE FROM machines WHERE id = $1', [m.id]);
        db.machines = db.machines.filter(x => x.id !== m.id);
        db.bookings = db.bookings.filter(x => x.machineId !== m.id);
        return sendJson(res, 200, { ok: true });
      }
    }

    // แอดมินกด "ตรวจสอบแล้ว" หลังซักเสร็จ → ตั้งตู้ว่างทันที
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

    // ประวัติการใช้งานรายวันของแต่ละตู้
    if (method === 'GET' && p === '/api/admin/history') {
      const date = String(u.searchParams.get('date') || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(res, 400, { ok: false, error: 'วันที่ไม่ถูกต้อง' });
      const tz = Number(u.searchParams.get('tz') || 0); // นาทีห่างจาก UTC (ไทย = 420)
      const start = Date.parse(date + 'T00:00:00Z') - (Number.isFinite(tz) ? tz : 0) * 60000;
      const end = start + 86400000;
      const machineId = String(u.searchParams.get('machineId') || '').trim();
      let sql = `SELECT b.id, b.machine_id, b.room, b.name, b.start_at, b.end_at,
                        b.finished, b.cancelled, b.verified, b.price, b.payment_method, b.paid, m.name AS machine_name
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
        paid: !!r.paid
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
          byMachine: Object.values(byMachine)
        }
      });
    }

    if (method === 'GET' && p === '/api/admin/residents') {
      return sendJson(res, 200, { ok: true, residents: db.residents });
    }

    if (method === 'POST' && p === '/api/admin/residents') {
      const name = String(body.name || '').trim();
      const room = String(body.room || '').trim();
      const phone = String(body.phone || '').trim();
      const code = String(body.code || '').trim();
      if (!name || !room || !code) return sendJson(res, 400, { ok: false, error: 'กรุณากรอกชื่อ เลขห้อง และรหัสเข้าใช้งานให้ครบ' });
      if (db.residents.some(r => r.room === room)) return sendJson(res, 400, { ok: false, error: 'ห้องนี้มีอยู่ในระบบแล้ว' });
      if (db.residents.some(r => r.code === code)) return sendJson(res, 400, { ok: false, error: 'รหัสนี้มีอยู่ในระบบแล้ว' });
      const resident = { id: 'r' + Date.now(), name, room, phone, code };
      await q('INSERT INTO residents (id, name, room, phone, code) VALUES ($1,$2,$3,$4,$5)',
        [resident.id, resident.name, resident.room, resident.phone, resident.code]);
      db.residents.push(resident);
      return sendJson(res, 200, { ok: true, resident });
    }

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
