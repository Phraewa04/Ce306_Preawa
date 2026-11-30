/**
 * resident.js — สคริปต์หน้าเว็บฝั่งลูกบ้าน (index.html)
 * เรียก API:
 *   POST /api/login/resident  ล็อกอินด้วยเลขห้อง + รหัส
 *   GET  /api/config          ค่าตั้งต้น (PromptPay/DEMO/เหรียญ)
 *   GET  /api/state           สถานะตู้ + การจองของฉัน (poll ทุก 3 วินาที)
 *   GET  /api/promptpay-qr    ขอ QR ตามจำนวนเงิน
 *   POST /api/book            จองตู้
 *   POST /api/cancel          ยกเลิกการจอง (ถ้าจ่าย QR จะแจ้งคืนเงินผ่าน PromptPay)
 */
const $ = (s) => document.querySelector(s);
const PICKUP_MS = 10 * 60 * 1000;

let me = null;
let curBooking = null;
let selectedMachine = null;
let doneDeadline = null;
let dismissedBannerId = null;
let payMethod = 'qr';
let payConfig = { promptpayConfigured: false, coins: [5, 10] };

const DAY_NAMES = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTH_NAMES = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const pad = n => String(n).padStart(2, '0');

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

// แนะนำจำนวนเหรียญ 5/10 บาทที่ต้องใส่ให้ตรงกับค่าซัก
function coinHint(amount) {
  const coins = payConfig.coins && payConfig.coins.length ? payConfig.coins.slice().sort((a, b) => b - a) : [10, 5];
  let left = amount;
  const use = {};
  coins.forEach(c => { use[c] = Math.floor(left / c); left -= use[c] * c; });
  if (left !== 0) return 'โปรดเตรียมเหรียญให้ครบตามค่าซัก';
  return coins.map(c => use[c] ? `เหรียญ ${c} บาท × ${use[c]}` : null).filter(Boolean).join(' + ');
}

function payLabel(b) {
  if (b.paymentMethod === 'qr') return b.paid ? 'ชำระด้วย QR แล้ว' : 'รอชำระด้วย QR';
  return 'รอชำระด้วยเหรียญ 5/10 บาทที่ตู้';
}

// แสดงเบอร์โทรแบบ 0xx-xxx-xxxx เพื่อให้อ่านง่าย
function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits || '-';
}

// แสดงการ์ดแจ้งคืนเงินหลังลูกบ้านยกเลิกการจองที่ชำระด้วย QR
// ข้อความระบุจำนวนเงินและเบอร์ PromptPay (เบอร์โทรศัพท์ที่ลงทะเบียน)
function renderRefundNotice(refund) {
  if (!refund || !refund.required) return;
  const box = $('#refund-notice');
  const text = $('#refund-notice-text');
  if (!box || !text) return;
  const phoneText = refund.phone ? formatPhone(refund.phone) : '';
  text.innerHTML = phoneText
    ? `ยกเลิกการจองแล้ว ระบบจะโอนเงินคืน <strong>${refund.amount} บาท</strong> ผ่าน PromptPay หมายเลข <strong>${escapeHtml(phoneText)}</strong> (เบอร์โทรศัพท์ที่ลงทะเบียน) ภายใน 1–3 วันทำการ กรุณาตรวจสอบยอดเงินในแอปธนาคาร`
    : `ยกเลิกการจองแล้ว ระบบจะโอนเงินคืน <strong>${refund.amount} บาท</strong> ผ่าน PromptPay แต่ไม่พบเบอร์โทรศัพท์ที่ลงทะเบียน กรุณาติดต่อแอดมินเพื่อแจ้งเบอร์รับเงินคืน`;
  box.classList.remove('hidden');
}

// ปิดการ์ดแจ้งคืนเงินและลบข้อความที่จำไว้ใน localStorage
function clearRefundNotice() {
  localStorage.removeItem('wash_refund_notice');
  $('#refund-notice').classList.add('hidden');
}

// เลือกวิธีชำระเงิน (QR / เหรียญ) และสลับ panel ที่แสดง
function setPayMethod(method) {
  payMethod = method;
  document.querySelectorAll('.pay-option').forEach(b => b.classList.toggle('active', b.dataset.pay === method));
  $('#pay-qr').classList.toggle('hidden', method !== 'qr');
  $('#pay-coin').classList.toggle('hidden', method !== 'coin');
  $('#confirm-book').textContent = method === 'qr' ? 'จ่ายแล้ว / ยืนยันการจอง' : 'จอง / ชำระที่ตู้';
  if (method === 'qr' && selectedMachine) loadQr(selectedMachine.price);
}

// โหลดค่าตั้งต้นจาก /api/config (มี PromptPay พร้อมไหม, โหมด DEMO, เหรียญที่รับ)
async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    const data = await res.json();
    if (data.ok) payConfig = data;
  } catch (err) {}
  // ถ้ายังไม่ได้ตั้งค่า PromptPay ให้เลือกชำระเหรียญเป็นค่าเริ่มต้น
  setPayMethod(payConfig.promptpayConfigured ? 'qr' : 'coin');
  const qrOption = document.querySelector('.pay-option[data-pay="qr"]');
  if (qrOption) {
    qrOption.disabled = !payConfig.promptpayConfigured;
    qrOption.title = payConfig.promptpayConfigured ? '' : 'แอดมินยังไม่ได้ตั้งค่า PromptPay';
    qrOption.textContent = payConfig.demoMode ? 'สแกน QR จำลอง (DEMO)' : 'สแกน QR PromptPay';
  }
  const qrPayNote = $('#qr-pay-note');
  if (qrPayNote) {
    qrPayNote.innerHTML = payConfig.demoMode
      ? 'สแกนด้วยกล้องมือถือจะขึ้นข้อความ <strong>"ทดสอบเท่านั้น ห้ามโอนเงิน"</strong><br><span class="muted">QR จำลองสำหรับสาธิต — ไม่ต้องโอนเงินจริง ไม่มีวันหมดอายุ</span>'
      : 'สแกนด้วยแอปธนาคาร แล้วกดปุ่มยืนยันด้านล่าง<br><span class="muted">ระบบตรวจสอบการจ่ายเอง กรุณาชำระก่อนกดยืนยัน</span>';
  }
}

// ขอ QR PromptPay ตามจำนวนเงินจาก /api/promptpay-qr แล้วแสดงในกล่อง QR
// ถ้าสร้างไม่ได้จะ fallback ไปใช้รูป QR ตัวอย่าง (ห้ามโอนเงินจริง)
async function loadQr(amount) {
  const box = $('#qr-box');
  if (!box) return;
  const note = $('#qr-fallback-note');
  if (note) note.classList.add('hidden');
  box.innerHTML = '<span class="muted">กำลังสร้าง QR...</span>';
  try {
    const res = await fetch('/api/promptpay-qr?amount=' + encodeURIComponent(amount));
    const data = await res.json();
    if (!data.ok || !data.qr) throw new Error(data.error || 'สร้าง QR ไม่สำเร็จ');
    box.innerHTML = `<img src="${data.qr}" alt="QR ${data.demo ? 'จำลอง' : 'PromptPay'} ${data.amount} บาท">`;
    if (note) {
      if (data.demo) {
        note.textContent = `QR จำลอง — ทดสอบเท่านั้น ห้ามโอนเงิน (จำนวน ${data.amount} บาท · ไม่มีวันหมดอายุ)`;
        note.className = 'qr-demo-note';
        note.classList.remove('hidden');
      } else {
        note.classList.add('hidden');
      }
    }
  } catch (err) {
    // ถ้าสร้าง QR จริงไม่ได้ ให้แสดง QR ตัวอย่างเพื่อเช็คหน้าจออย่างเดียว (ห้ามโอนเงินจริง)
    box.innerHTML = '<img src="img/qr-demo.png" alt="QR ตัวอย่าง (ทดสอบหน้าจอ)">';
    if (note) {
      note.className = 'qr-fallback-note';
      note.textContent = `QR ตัวอย่าง — ใช้ทดสอบการแสดงผลเท่านั้น อย่าโอนเงินจริง (สาเหตุ: ${err.message || 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ'})`;
      note.classList.remove('hidden');
    }
  }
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
    const notes = [880, 1108.73, 1318.51];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(g);
      g.connect(ctx.destination);
      const t0 = ctx.currentTime + i * 0.25;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      o.start(t0);
      o.stop(t0 + 0.5);
    });
  } catch (e) {}
}

function showDoneBanner(b) {
  if (dismissedBannerId === b.id) return;
  doneDeadline = b.pickupDeadline || b.endAt + PICKUP_MS;
  $('#done-banner').classList.remove('hidden');
  updateDoneBanner();
}

function updateDoneBanner() {
  const banner = $('#done-banner');
  if (banner.classList.contains('hidden') || !doneDeadline) return;
  const remain = doneDeadline - Date.now();
  const el = $('#done-remain');
  if (remain > 0) {
    el.textContent = `เหลือเวลารับผ้า ${fmtCountdown(remain)} · กรุณามาก่อน ${fmtTime(doneDeadline)} น.`;
  } else {
    el.textContent = 'เกินเวลารับผ้า 10 นาทีแล้ว กรุณาติดต่อแอดมิน';
  }
}

function notifyWashDone(machineName) {
  playChime();
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('ซักผ้าเสร็จแล้ว!', {
      body: `${machineName} ซักเสร็จแล้ว กรุณาลงไปเอาผ้าภายใน 10 นาที`
    });
  }
  showToast('ซักผ้าเสร็จแล้ว! กรุณาลงไปเอาผ้าภายใน 10 นาที', 'success', 6000);
}

async function onLogin(e) {
  e.preventDefault();
  const room = $('#room').value.trim();
  const code = $('#code').value.trim();
  try {
    const res = await fetch('/api/login/resident', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room, code })
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error, 'error'); return; }
    me = { room: data.resident.room, name: data.resident.name, code };
    localStorage.setItem('wash_user', JSON.stringify(me));
    enterMain();
  } catch (err) {
    showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', 'error');
  }
}

function enterMain() {
  $('#login-section').classList.add('hidden');
  $('#main-section').classList.remove('hidden');
  $('#welcome').textContent = `สวัสดี คุณ${me.name} (ห้อง ${me.room})`;
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
  tickClock();
  poll();
}

function onLogout() {
  localStorage.removeItem('wash_user');
  location.reload();
}

// ดึงสถานะล่าสุดจาก /api/state ทุก 3 วินาที แล้วอัปเดตหน้าจอ
async function poll() {
  if (!me) return;
  try {
    const res = await fetch(`/api/state?room=${encodeURIComponent(me.room)}&code=${encodeURIComponent(me.code)}`);
    const data = await res.json();
    renderMachines(data.machines);
    renderMyBooking(data.myBooking);
  } catch (err) {}
}

// วาดการ์ดตู้ซักผ้าทั้งหมด พร้อมปุ่มจองเฉพาะตู้ที่ว่าง
function renderMachines(machines) {
  const grid = $('#machines-grid');
  grid.innerHTML = '';
  const statusLabels = { available: 'ว่าง', busy: 'กำลังใช้งาน', maintenance: 'ปรับปรุง', checking: 'รอตรวจสอบ' };
  machines.forEach(m => {
    const card = document.createElement('div');
    card.className = 'machine-card ' + m.status;
    let inner = `
      <div class="machine-head">
        <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <rect x="4" y="2.5" width="16" height="19" rx="2.5"></rect>
          <circle cx="12" cy="13" r="5"></circle>
          <circle cx="12" cy="13" r="2.2"></circle>
          <path d="M7 5.5h3.5"></path>
          <path d="M16.5 5.2h.01"></path>
        </svg>
        <h3>${escapeHtml(m.name)}</h3>
      </div>
      <div class="machine-specs">
        <span class="spec">ความจุ ${m.capacityKg} กก.</span>
        <span class="spec price">${m.price} บาท/ครั้ง</span>
        <span class="spec coin">รับเหรียญ 5 / 10 บาท</span>
      </div>
      <span class="status-pill ${m.status}">${statusLabels[m.status] || m.status}</span>`;
    if (m.booking) {
      const mine = m.booking.room === me.room;
      inner += `<div class="booking-info">${mine ? 'การจองของคุณกำลังทำงาน' : 'ห้อง ' + escapeHtml(m.booking.room) + ' กำลังใช้งาน'} · เสร็จ ${fmtTime(m.booking.endAt)} น. · เหลือ <strong class="mini-count" data-end="${m.booking.endAt}"></strong></div>`;
    } else if (m.check) {
      inner += `<div class="booking-info">ซักเสร็จ ${fmtTime(m.check.endAt)} น. · รอแอดมินตรวจสอบตู้</div>`;
    }
    if (m.status === 'available' && !m.booking) {
      inner += `<button class="btn primary book-btn" data-id="${m.id}" data-name="${escapeHtml(m.name)}" data-cap="${m.capacityKg}" data-price="${m.price}">จองใช้งาน</button>`;
    }
    card.innerHTML = inner;
    grid.appendChild(card);
  });
  grid.querySelectorAll('.book-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      selectedMachine = {
        id: btn.dataset.id,
        name: btn.dataset.name,
        capacityKg: btn.dataset.cap,
        price: btn.dataset.price
      };
      $('#modal-machine-name').textContent = selectedMachine.name;
      $('#modal-machine-info').textContent = `ความจุ ${selectedMachine.capacityKg} กก. · ค่าซัก ${selectedMachine.price} บาท/ครั้ง (รับเหรียญ 5 / 10 บาท)`;
      $('#modal-total').textContent = selectedMachine.price;
      $('#coin-hint').textContent = `แนะนำ: ${coinHint(selectedMachine.price)}`;
      $('#modal').classList.remove('hidden');
      await loadConfig();
    });
  });
  updateMiniCounts();
}

// แสดงการ์ด "กำลังซัก" ของลูกบ้าน พร้อมนับถอยหลัง/ปุ่มยกเลิก
function renderMyBooking(b) {
  curBooking = b;
  const card = $('#my-booking');
  if (!b || b.cancelled) {
    card.classList.add('hidden');
    return;
  }
  const now = Date.now();
  const pickupDeadline = b.pickupDeadline || b.endAt + PICKUP_MS;
  card.classList.remove('hidden');
  $('#booking-machine').textContent = b.machineName;
  $('#booking-room').textContent = 'ห้อง ' + me.room;
  $('#pickup-line').textContent = `หลังซักเสร็จ กรุณามารับผ้าภายใน 10 นาที (ก่อน ${fmtTime(pickupDeadline)} น.)`;

  if (b.finished) {
    card.classList.add('done');
    $('#booking-countdown').textContent = '00:00';
    $('#booking-progress').style.width = '100%';
    $('#cancel-booking').classList.add('hidden');
    const remain = pickupDeadline - now;
    if (remain > 0) {
      $('#booking-detail').textContent = `ซักเสร็จเวลา ${fmtTime(b.endAt)} น. · ค่าซัก ${b.price} บาท · ${payLabel(b)}`;
      card.classList.remove('expired');
    } else {
      $('#booking-detail').textContent = `ซักเสร็จเวลา ${fmtTime(b.endAt)} น. · เกินเวลารับผ้าแล้ว`;
      card.classList.add('expired');
    }
    showDoneBanner(b);
    if (localStorage.getItem('wash_notified_' + b.id) !== '1') {
      localStorage.setItem('wash_notified_' + b.id, '1');
      notifyWashDone(b.machineName);
    }
  } else {
    card.classList.remove('done', 'expired');
    $('#cancel-booking').classList.remove('hidden');
    $('#booking-detail').textContent = `เริ่ม ${fmtTime(b.startAt)} น. · คาดว่าจะเสร็จ ${fmtTime(b.endAt)} น. · ค่าซัก ${b.price} บาท · ${payLabel(b)}`;
    tickBooking();
  }
}

function tickBooking() {
  if (!curBooking || curBooking.finished || curBooking.cancelled) return;
  const now = Date.now();
  const remain = curBooking.endAt - now;
  $('#booking-countdown').textContent = fmtCountdown(remain);
  const total = curBooking.endAt - curBooking.startAt;
  const pct = total > 0 ? Math.min(100, Math.max(0, ((now - curBooking.startAt) / total) * 100)) : 100;
  $('#booking-progress').style.width = pct + '%';
}

function updateMiniCounts() {
  document.querySelectorAll('.mini-count').forEach(el => {
    const ms = +el.dataset.end - Date.now();
    el.textContent = ms > 0 ? fmtCountdown(ms) : '00:00';
  });
}

// ยืนยันการจอง: ส่งข้อมูลตู้/เวลา/วิธีชำระไปที่ POST /api/book
async function confirmBook() {
  if (!selectedMachine) return;
  const minutes = parseInt($('#duration').value, 10);
  try {
    const res = await fetch('/api/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        machineId: selectedMachine.id,
        room: me.room,
        code: me.code,
        minutes,
        paymentMethod: payMethod,
        paid: payMethod === 'qr'
      })
    });
    const data = await res.json();
    if (!data.ok) { showToast(data.error, 'error'); return; }
    dismissedBannerId = null;
    $('#modal').classList.add('hidden');
    const payText = payMethod === 'qr' ? 'ชำระผ่าน QR แล้ว' : 'ชำระด้วยเหรียญที่ตู้';
    showToast(`จอง${selectedMachine.name}สำเร็จ · ${payText} · ${selectedMachine.price} บาท`, 'success');
    poll();
  } catch (err) {
    showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', 'error');
  }
}

// ยกเลิกการจองของลูกบ้าน
// ถ้าจองนี้ชำระด้วย QR แล้ว เซิร์ฟเวอร์จะตอบ refund.required = true
// แล้วหน้าเว็บจะแสดงข้อความว่าจะโอนเงินคืนผ่าน PromptPay ตามเบอร์ที่ลงทะเบียน
async function cancelBooking() {
  if (!curBooking || curBooking.finished) return;
  if (!confirm('ต้องการยกเลิกการจองนี้หรือไม่?')) return;
  const cancelledId = curBooking.id;
  try {
    const res = await fetch('/api/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: me.room, code: me.code, bookingId: cancelledId })
    });
    const data = await res.json();
    if (data.ok) {
      localStorage.setItem('wash_notified_' + cancelledId, '1');
      $('#done-banner').classList.add('hidden');
      doneDeadline = null;
      if (data.refund && data.refund.required) {
        // จำข้อความไว้ เพื่อให้ยังเห็นแม้รีเฟรชหน้า
        localStorage.setItem('wash_refund_notice', JSON.stringify({ ...data.refund, bookingId: cancelledId }));
        renderRefundNotice(data.refund);
        showToast('ยกเลิกการจองแล้ว · ระบบจะโอนเงินคืนผ่าน PromptPay', 'info', 5000);
      } else {
        showToast('ยกเลิกการจองแล้ว', 'info');
      }
      poll();
    } else {
      showToast(data.error, 'error');
    }
  } catch (err) {
    showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', 'error');
  }
}

// จุดเริ่มต้นของหน้าเว็บ: ผูก event ทั้งหมด แล้วโหลดผู้ใช้ที่เคยล็อกอินไว้
function init() {
  $('#login-form').addEventListener('submit', onLogin);
  $('#logout-btn').addEventListener('click', onLogout);
  $('#confirm-book').addEventListener('click', confirmBook);
  document.querySelectorAll('.pay-option').forEach(b => {
    b.addEventListener('click', () => { if (!b.disabled) setPayMethod(b.dataset.pay); });
  });
  $('#close-modal').addEventListener('click', () => $('#modal').classList.add('hidden'));
  $('#cancel-booking').addEventListener('click', cancelBooking);
  $('#close-refund-notice').addEventListener('click', clearRefundNotice);
  $('#close-done').addEventListener('click', () => {
    $('#done-banner').classList.add('hidden');
    dismissedBannerId = curBooking ? curBooking.id : null;
    doneDeadline = null;
  });
  // ถ้าเคยยกเลิกการจองที่จ่าย QR แล้ว ให้แสดงข้อความคืนเงินต่อหลังรีเฟรช
  const savedRefund = localStorage.getItem('wash_refund_notice');
  if (savedRefund) {
    try { renderRefundNotice(JSON.parse(savedRefund)); }
    catch (e) { localStorage.removeItem('wash_refund_notice'); }
  }
  const saved = localStorage.getItem('wash_user');
  if (saved) {
    try {
      me = JSON.parse(saved);
      enterMain();
    } catch (e) {
      localStorage.removeItem('wash_user');
    }
  }
  tickClock();
  setInterval(poll, 3000);
  setInterval(() => { tickClock(); updateMiniCounts(); tickBooking(); updateDoneBanner(); }, 1000);
}

init();
