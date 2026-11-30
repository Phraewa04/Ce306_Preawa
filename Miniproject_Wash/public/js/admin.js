/**
 * admin.js — สคริปต์หน้าเว็บฝั่งแอดมิน (admin.html)
 * เรียก API:
 *   POST /api/login/admin          ล็อกอินด้วยรหัสแอดมิน
 *   GET  /api/state                สถานะตู้ + pendingChecks + pendingRefunds (poll ทุก 3 วินาที)
 *   POST /api/admin/machines       เพิ่มตู้
 *   PUT  /api/admin/machines/:id   เปลี่ยนสถานะ/แก้ข้อมูลตู้
 *   DELETE /api/admin/machines/:id ลบตู้
 *   POST /api/admin/check          ยืนยันตรวจสอบหลังซักเสร็จ
 *   POST /api/admin/refund         ยืนยันโอนเงินคืนลูกบ้าน (QR)
 *   GET  /api/admin/history        ประวัติการใช้งานรายวัน
 *   GET/POST/DELETE /api/admin/residents  จัดการลูกบ้าน
 */
const $ = (s) => document.querySelector(s);
let pw = sessionStorage.getItem('wash_admin') || '';
let pollCount = 0;

const DAY_NAMES = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTH_NAMES = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const pad = n => String(n).padStart(2, '0');

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtCountdown(ms) {
  if (ms < 0) ms = 0;
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// แสดงเบอร์โทรแบบ 0xx-xxx-xxxx
function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits || '-';
}

function tickClock() {
  const d = new Date();
  if ($('#clock-date')) {
    $('#clock-date').textContent = `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
  }
  if ($('#clock-time')) {
    $('#clock-time').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
}

function showToast(msg, type = 'info', duration = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + type;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), duration);
}

function playChime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [880, 1108.73, 1318.51].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(g);
      g.connect(ctx.destination);
      const t0 = ctx.currentTime + i * 0.25;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      o.start(t0);
      o.stop(t0 + 0.5);
    });
  } catch (e) {}
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'x-admin-password': pw },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  return res.json();
}

async function onLogin(e) {
  e.preventDefault();
  pw = $('#admin-password').value;
  const data = await api('/api/login/admin', { method: 'POST', body: { password: pw } });
  if (!data.ok) { showToast(data.error, 'error'); return; }
  sessionStorage.setItem('wash_admin', pw);
  enterAdmin();
}

function enterAdmin() {
  $('#login-section').classList.add('hidden');
  $('#admin-section').classList.remove('hidden');
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
  tickClock();
  poll();
  // โหลดตารางประวัติ + แดชบอร์ดทันทีหลังล็อกอิน (ไม่ต้องรอ 30 วินาที)
  loadHistory();
  loadDashboard();
}

function onLogout() {
  sessionStorage.removeItem('wash_admin');
  pw = '';
  location.reload();
}

const statusLabels = { available: 'ว่าง', busy: 'กำลังใช้งาน', maintenance: 'ปรับปรุง', checking: 'รอตรวจสอบ' };

async function poll() {
  if (!pw) return;
  pollCount += 1;
  try {
    const data = await api('/api/state');
    if (data.machines) {
      renderMachines(data.machines);
      populateHistorySelect(data.machines);
    }
    if (data.pendingChecks) renderAlerts(data.pendingChecks);
    if (data.pendingRefunds) renderRefunds(data.pendingRefunds);
  } catch (err) {}
  loadResidents();
  if (pollCount % 10 === 0) {
    loadHistory();   // รีเฟรชตารางประวัติทุก 30 วินาที
    loadDashboard(); // รีเฟรชแดชบอร์ดสรุปทุก 30 วินาที
  }
}

function renderAlerts(checks) {
  const box = $('#admin-alerts');
  box.innerHTML = '';
  if (!checks.length) {
    box.innerHTML = '<p class="muted">ไม่มีรายการที่ต้องตรวจสอบตอนนี้</p>';
    return;
  }
  checks.forEach(c => {
    if (sessionStorage.getItem('admin_notified_' + c.bookingId) !== '1') {
      sessionStorage.setItem('admin_notified_' + c.bookingId, '1');
      playChime();
      showToast(`ตู้ ${c.machineName} ซักเสร็จแล้ว กรุณาตรวจสอบภายใน 15 นาที`, 'error', 6000);
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('แจ้งเตือนแอดมิน: ซักผ้าเสร็จแล้ว', {
          body: `${c.machineName} ห้อง ${c.room} ซักเสร็จแล้ว ให้ตรวจสอบและตั้งเป็นตู้ว่างภายใน 15 นาที`
        });
      }
    }
    const card = document.createElement('div');
    card.className = 'alert-card' + (c.overdue ? ' overdue' : '');
    card.innerHTML = `
      <div>
        <strong>${c.overdue ? 'เกินกำหนดแล้ว! ' : ''}ตู้ ${escapeHtml(c.machineName)} ซักเสร็จแล้ว</strong>
        <div>ห้อง ${escapeHtml(c.room)} (${escapeHtml(c.name)}) · เสร็จเวลา ${fmtTime(c.endAt)} น.</div>
        <div class="alert-deadline" data-deadline="${c.deadline}">${c.overdue
          ? `เกิน 15 นาทีแล้ว กรุณาตรวจสอบด่วน`
          : `เหลือ ${fmtCountdown(c.remainMs)} · ตรวจสอบก่อน ${fmtTime(c.deadline)} น.`}</div>
      </div>
      <button class="btn small primary" data-check="${escapeHtml(c.bookingId)}">ตรวจสอบแล้ว / ตั้งเป็นว่าง</button>`;
    card.querySelector('button').addEventListener('click', async () => {
      const data = await api('/api/admin/check', { method: 'POST', body: { bookingId: c.bookingId } });
      if (data.ok) showToast('ตรวจสอบแล้ว ตู้ถูกตั้งเป็นว่างเรียบร้อย', 'success');
      else showToast(data.error || 'ตรวจสอบไม่สำเร็จ', 'error');
      poll();
    });
    box.appendChild(card);
  });
  updateAlertTimers();
}

function updateAlertTimers() {
  // อัปเดตตัวเลขนับถอยหลังในแจ้งเตือนโดยไม่ต้องรอ poll
  document.querySelectorAll('.alert-card').forEach(card => {
    const el = card.querySelector('.alert-deadline');
    if (el && el.dataset.deadline) {
      const remain = +el.dataset.deadline - Date.now();
      el.textContent = remain > 0
        ? `เหลือ ${fmtCountdown(remain)} · ตรวจสอบก่อน ${fmtTime(+el.dataset.deadline)} น.`
        : 'เกิน 15 นาทีแล้ว กรุณาตรวจสอบด่วน';
    }
  });
}

// แสดงรายการรอคืนเงิน (ลูกบ้านยกเลิกหลังชำระด้วย QR)
// การ์ดจะบอกจำนวนเงิน เบอร์ PromptPay ของลูกบ้าน และปุ่มยืนยันว่าโอนคืนแล้ว
function renderRefunds(refunds) {
  const box = $('#admin-refunds');
  if (!box) return;
  box.innerHTML = '';
  if (!refunds.length) {
    box.innerHTML = '<p class="muted">ไม่มีรายการรอคืนเงินตอนนี้</p>';
    return;
  }
  refunds.forEach(r => {
    // แจ้งเตือนครั้งแรกที่มีรายการรอคืนเงินใหม่
    if (sessionStorage.getItem('admin_refund_notified_' + r.bookingId) !== '1') {
      sessionStorage.setItem('admin_refund_notified_' + r.bookingId, '1');
      playChime();
      showToast(`มีรายการรอคืนเงิน ${r.price} บาท (ห้อง ${r.room})`, 'error', 6000);
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('แจ้งเตือนแอดมิน: มีรายการรอคืนเงิน', {
          body: `ห้อง ${r.room} ยกเลิกหลังชำระ QR — โอนคืน ${r.price} บาท ผ่าน PromptPay ${formatPhone(r.phone)}`
        });
      }
    }
    const card = document.createElement('div');
    card.className = 'alert-card refund';
    card.innerHTML = `
      <div>
        <strong>รอคืนเงิน ${r.price} บาท</strong>
        <div>ห้อง ${escapeHtml(r.room)} (${escapeHtml(r.name)}) · ${escapeHtml(r.machineName)}</div>
        <div>PromptPay: <strong>${escapeHtml(r.phone ? formatPhone(r.phone) : 'ไม่พบเบอร์โทร')}</strong></div>
        <div class="alert-deadline muted">จองเวลา ${fmtTime(r.startAt)} น. · ยกเลิกหลังชำระ QR</div>
      </div>
      <button class="btn small warn" data-refund="${escapeHtml(r.bookingId)}">โอนคืนแล้ว / ยืนยัน</button>`;
    card.querySelector('button').addEventListener('click', async () => {
      if (!confirm(`ยืนยันว่าโอนเงินคืน ${r.price} บาท ให้ห้อง ${r.room} แล้วหรือไม่?`)) return;
      const data = await api('/api/admin/refund', { method: 'POST', body: { bookingId: r.bookingId } });
      if (data.ok) showToast('ยืนยันการคืนเงินแล้ว', 'success');
      else showToast(data.error || 'ยืนยันการคืนเงินไม่สำเร็จ', 'error');
      poll();
    });
    box.appendChild(card);
  });
}

// วาดการ์ดตู้ซักผ้าฝั่งแอดมิน พร้อมปุ่มเปลี่ยนสถานะ/ลบ
function renderMachines(machines) {
  const grid = $('#machines-grid');
  grid.innerHTML = '';
  if (!machines.length) {
    grid.innerHTML = '<p class="muted">ยังไม่มีตู้ซักผ้าในระบบ เพิ่มตู้ซักผ้าได้ด้านล่าง</p>';
    return;
  }
  machines.forEach(m => {
    const card = document.createElement('div');
    card.className = 'machine-card ' + m.status;
    let bookingLine = '<div class="booking-info muted">ไม่มีรายการจอง</div>';
    if (m.booking) {
      const payText = m.booking.paymentMethod === 'qr'
        ? (m.booking.paid ? 'ชำระ QR แล้ว' : 'รอชำระ QR')
        : 'รอชำระเหรียญ 5/10 บาท';
      bookingLine = `<div class="booking-info">ห้อง ${escapeHtml(m.booking.room)} (${escapeHtml(m.booking.name)}) · เสร็จ ${fmtTime(m.booking.endAt)} น. · เหลือ <strong class="mini-count" data-end="${m.booking.endAt}"></strong> · ${payText}</div>`;
    } else if (m.check) {
      bookingLine = `<div class="booking-info">ซักเสร็จ ${fmtTime(m.check.endAt)} น. · รอตรวจสอบ</div>`;
    }
    card.innerHTML = `
      <div class="machine-head">
        <h3>${escapeHtml(m.name)}</h3>
        <span class="status-pill ${m.status}">${statusLabels[m.status] || m.status}</span>
      </div>
      <div class="machine-specs">
        <span class="spec">ความจุ ${m.capacityKg} กก.</span>
        <span class="spec price">${m.price} บาท/ครั้ง</span>
      </div>
      ${bookingLine}
      <div class="btn-row">
        <button class="btn small" data-id="${m.id}" data-act="available" ${m.status === 'available' ? 'disabled' : ''}>ตั้งเป็นว่าง</button>
        <button class="btn small" data-id="${m.id}" data-act="maintenance" ${m.status === 'maintenance' ? 'disabled' : ''}>ปรับปรุง</button>
        <button class="btn small danger" data-id="${m.id}" data-act="delete">ลบตู้</button>
      </div>`;
    grid.appendChild(card);
  });
  grid.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      if (act === 'delete') {
        if (!confirm('ต้องการลบตู้ซักผ้านี้หรือไม่?')) return;
        await api('/api/admin/machines/' + id, { method: 'DELETE' });
        showToast('ลบตู้ซักผ้าแล้ว', 'info');
      } else {
        const data = await api('/api/admin/machines/' + id, { method: 'PUT', body: { status: act } });
        if (data.ok) showToast('อัปเดตสถานะเป็น "' + statusLabels[act] + '" แล้ว', 'success');
        else showToast(data.error || 'อัปเดตสถานะไม่สำเร็จ', 'error');
      }
      poll();
    });
  });
  updateMiniCounts();
}

function updateMiniCounts() {
  document.querySelectorAll('.mini-count').forEach(el => {
    const ms = +el.dataset.end - Date.now();
    el.textContent = ms > 0 ? fmtCountdown(ms) : '00:00';
  });
}

function populateHistorySelect(machines) {
  const select = $('#history-machine');
  const signature = machines.map(m => m.id + ':' + m.name).join('|');
  if (select.dataset.signature === signature) return;
  const current = select.value;
  select.innerHTML = '<option value="">ทุกตู้</option>';
  machines.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    select.appendChild(opt);
  });
  select.value = machines.some(m => m.id === current) ? current : '';
  select.dataset.signature = signature;
}

function historyStatus(x) {
  if (x.cancelled) return '<span class="tag cancelled">ยกเลิก</span>';
  if (!x.finished) return '<span class="tag running">กำลังซัก</span>';
  if (!x.verified) return '<span class="tag checking">รอตรวจสอบ</span>';
  return '<span class="tag done">เสร็จแล้ว</span>';
}

// แสดงสถานะการชำระ + สถานะคืนเงิน (ถ้ามี) ในตารางประวัติ
function paymentStatus(x) {
  if (x.refundStatus === 'pending') return '<span class="tag refund-pending">รอคืนเงิน</span>';
  if (x.refundStatus === 'refunded') return '<span class="tag refunded">คืนเงินแล้ว</span>';
  if (x.paymentMethod === 'qr') {
    return x.paid ? '<span class="tag paid">QR แล้ว</span>' : '<span class="tag unpaid">รอ QR</span>';
  }
  return '<span class="tag unpaid">เหรียญที่ตู้</span>';
}

async function loadHistory() {
  if (!pw) return;
  const date = $('#history-date').value;
  if (!date) return;
  const machineId = $('#history-machine').value;
  const tz = -new Date().getTimezoneOffset();
  try {
    const data = await api(`/api/admin/history?date=${encodeURIComponent(date)}&machineId=${encodeURIComponent(machineId)}&tz=${tz}`);
    if (!data.ok) { showToast(data.error || 'โหลดประวัติไม่สำเร็จ', 'error'); return; }
    const tbody = $('#history-body');
    tbody.innerHTML = '';
    if (!data.items.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted">ไม่มีรายการใช้งานในวันนี้</td></tr>';
    } else {
      data.items.forEach(x => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${fmtTime(x.startAt)}–${fmtTime(x.endAt)} น.</td>
          <td>${escapeHtml(x.machineName)}</td>
          <td>${escapeHtml(x.room)}</td>
          <td>${escapeHtml(x.name)}</td>
          <td>${x.minutes} นาที</td>
          <td>${x.price} บาท</td>
          <td>${paymentStatus(x)}</td>
          <td>${historyStatus(x)}</td>`;
        tbody.appendChild(tr);
      });
    }
    const s = data.summary;
    const perMachine = s.byMachine.length
      ? ' · ' + s.byMachine.map(m => `${escapeHtml(m.name)} ${m.count} ครั้ง (${m.income} บาท)`).join(' / ')
      : '';
    const refundText = s.pendingRefunds ? ` · รอคืนเงิน ${s.pendingRefunds} รายการ` : '';
    $('#history-summary').textContent = `วันที่ ${date} · ใช้งาน ${s.count} ครั้ง · ยกเลิก ${s.cancelled} ครั้ง · รายได้รวม ${s.income} บาท${refundText}${perMachine}`;
  } catch (err) {
    showToast('โหลดประวัติไม่สำเร็จ', 'error');
  }
}

// โหลดแดชบอร์ดสรุปการใช้งานรายวัน
// ใช้ API เดียวกับตารางประวัติ (/api/admin/history) ซึ่งดึงข้อมูลจาก PostgreSQL
// จึงตรงกับข้อมูลใน pgAdmin (ตาราง bookings และ view usage_history)
async function loadDashboard() {
  if (!pw) return;
  const dateEl = $('#dashboard-date');
  if (!dateEl || !dateEl.value) return;
  const date = dateEl.value;
  const tz = -new Date().getTimezoneOffset();
  try {
    const data = await api(`/api/admin/history?date=${encodeURIComponent(date)}&machineId=&tz=${tz}`);
    if (!data.ok) { showToast(data.error || 'โหลดแดชบอร์ดไม่สำเร็จ', 'error'); return; }
    const s = data.summary;
    $('#dash-count').textContent = s.count;
    $('#dash-cancelled').textContent = s.cancelled;
    $('#dash-income').textContent = s.income;
    $('#dash-refund').textContent = s.pendingRefunds || 0;
    // ข้อความสรุปแบบเดียวกับตัวอย่าง: วันที่ ... · ใช้งาน X ครั้ง · ยกเลิก Y ครั้ง · รายได้รวม Z บาท
    const caption = $('#dashboard-caption');
    if (caption) {
      caption.textContent = `วันที่ ${date} · ใช้งาน ${s.count} ครั้ง · ยกเลิก ${s.cancelled} ครั้ง · รายได้รวม ${s.income} บาท${s.pendingRefunds ? ` · รอคืนเงิน ${s.pendingRefunds} รายการ` : ''}`;
    }

    const box = $('#dashboard-machines');
    box.innerHTML = '';
    if (!s.byMachine.length) {
      box.innerHTML = '<p class="muted">ไม่มีการใช้งานของตู้ในวันนี้</p>';
      return;
    }
    s.byMachine.forEach(m => {
      const el = document.createElement('div');
      el.className = 'dash-machine';
      el.innerHTML = `<strong>${escapeHtml(m.name)}</strong><span>${m.count} ครั้ง (${m.income} บาท)</span>`;
      box.appendChild(el);
    });
  } catch (err) {
    showToast('โหลดแดชบอร์ดไม่สำเร็จ', 'error');
  }
}

function localDateString(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function loadResidents() {
  const data = await api('/api/admin/residents');
  if (!data.ok) return;
  const tbody = $('#residents-body');
  tbody.innerHTML = '';
  if (!data.residents.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted">ยังไม่มีลูกบ้านในระบบ เพิ่มลูกบ้านใหม่ได้ด้านบน</td></tr>';
    return;
  }
  data.residents.forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(r.room)}</td>
      <td>${escapeHtml(r.name)}</td>
      <td>${escapeHtml(r.phone || '-')}</td>
      <td>${escapeHtml(r.code)}</td>
      <td><button class="btn small danger">ลบ</button></td>`;
    tr.querySelector('button').addEventListener('click', async () => {
      if (!confirm(`ลบลูกบ้านห้อง ${r.room} (${r.name}) ?`)) return;
      await api('/api/admin/residents/' + r.id, { method: 'DELETE' });
      showToast('ลบลูกบ้านเรียบร้อย', 'info');
      loadResidents();
    });
    tbody.appendChild(tr);
  });
}

async function init() {
  $('#history-date').value = localDateString(new Date());
  $('#dashboard-date').value = localDateString(new Date());
  $('#login-form').addEventListener('submit', onLogin);
  $('#logout-btn').addEventListener('click', onLogout);
  $('#load-history').addEventListener('click', loadHistory);
  $('#history-date').addEventListener('change', loadHistory);
  $('#history-machine').addEventListener('change', loadHistory);
  $('#load-dashboard').addEventListener('click', loadDashboard);
  $('#dashboard-date').addEventListener('change', loadDashboard);
  // ปุ่ม "ดูแดชบอร์ด" ที่หัวหน้า — เลื่อนไปการ์ดแล้วโหลดข้อมูลล่าสุด
  $('#goto-dashboard').addEventListener('click', () => {
    const card = $('.dashboard-card');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    loadDashboard();
  });
  $('#add-machine-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      name: $('#machine-name').value.trim(),
      capacityKg: $('#machine-capacity').value,
      price: $('#machine-price').value
    };
    const data = await api('/api/admin/machines', { method: 'POST', body });
    if (data.ok) {
      $('#machine-name').value = '';
      showToast(`เพิ่ม ${body.name} (ความจุ ${data.machine.capacityKg} กก. · ${data.machine.price} บาท) แล้ว`, 'success');
      poll();
    } else {
      showToast(data.error, 'error');
    }
  });
  $('#add-resident-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      name: $('#resident-name').value.trim(),
      room: $('#resident-room').value.trim(),
      phone: $('#resident-phone').value.trim(),
      code: $('#resident-code').value.trim()
    };
    const data = await api('/api/admin/residents', { method: 'POST', body });
    if (data.ok) {
      showToast(`เพิ่มลูกบ้านห้อง ${body.room} เรียบร้อย`, 'success');
      e.target.reset();
      loadResidents();
    } else {
      showToast(data.error, 'error');
    }
  });
  if (pw) {
    const data = await api('/api/login/admin', { method: 'POST', body: { password: pw } });
    if (data.ok) enterAdmin();
    else sessionStorage.removeItem('wash_admin');
  }
  tickClock();
  setInterval(poll, 3000);
  setInterval(() => {
    tickClock();
    updateMiniCounts();
    updateAlertTimers();
  }, 1000);
}

init();
