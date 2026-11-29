// สร้างหน้าหลักฐานผลการทำงานจากข้อมูลจริงในระบบ (API) → evidence/evidence.html
// Usage: node generate-evidence.js
const fs = require('fs');
const path = require('path');

const BASE = 'http://localhost:3000';
const OUT_DIR = path.join(__dirname, 'evidence');
const ADMIN = { 'x-admin-password': 'admin1234' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const fmtDate = (ms) => new Date(ms).toLocaleString('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short'
});

(async () => {
  const [config, state, history, residents, qr] = await Promise.all([
    fetch(`${BASE}/api/config`).then(r => r.json()),
    fetch(`${BASE}/api/state`).then(r => r.json()),
    fetch(`${BASE}/api/admin/history?date=${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())}&tz=420`, { headers: ADMIN }).then(r => r.json()),
    fetch(`${BASE}/api/admin/residents`, { headers: ADMIN }).then(r => r.json()),
    fetch(`${BASE}/api/promptpay-qr?amount=30`).then(r => r.json())
  ]);

  const rows = (history.items || []).map(x => `
    <tr>
      <td>${esc(fmtDate(x.startAt))}</td>
      <td>${esc(x.machineName)}</td>
      <td>${esc(x.room)}</td>
      <td>${esc(x.residentName || x.name)}</td>
      <td>${esc(x.minutes)} นาที</td>
      <td>${esc(x.price)} บาท</td>
      <td>${esc(x.paymentMethod === 'qr' ? 'QR จำลอง' : 'เหรียญที่ตู้')}</td>
      <td>${x.cancelled ? 'ยกเลิก' : (x.finished ? 'เสร็จแล้ว' : 'กำลังซัก')}</td>
    </tr>`).join('');

  const machineCards = (state.machines || []).map(m => `
    <div class="card">
      <div class="card-name">${esc(m.name)}</div>
      <div class="card-meta">ความจุ ${esc(m.capacityKg || m.capacity || 10)} กก.</div>
      <div class="card-price">${esc(m.price)} บาท</div>
      <div class="card-status status-${esc(String(m.status || '').toLowerCase().replace(/\s/g, '-'))}">${esc(m.status || m.statusLabel || 'พร้อมใช้งาน')}</div>
    </div>`).join('');

  const residentRows = (residents.residents || []).slice(0, 8).map(r => `
    <tr><td>${esc(r.room)}</td><td>${esc(r.name)}</td><td>${esc(r.code)}</td></tr>`).join('');

  const byMachine = (history.summary?.byMachine || []).map(b => `
    <li>${esc(b.name)} — ${esc(b.count)} ครั้ง / ${esc(b.income)} บาท</li>`).join('');

  const html = `<!DOCTYPE html>
<html lang="th"><head><meta charset="UTF-8">
<title>WASHCONNECT — หลักฐานผลการทำงาน</title>
<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box} body{margin:0;font-family:'Prompt',Tahoma,sans-serif;background:#f1f5f9;color:#1e293b;padding:36px 44px}
  header{background:linear-gradient(135deg,#0f172a,#0369a1);color:#fff;border-radius:18px;padding:28px 34px;margin-bottom:24px}
  header h1{margin:0;font-size:32px} header p{margin:6px 0 0;color:#bae6fd;font-size:16px}
  .badges{margin-top:14px} .badge{display:inline-block;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);
    padding:5px 14px;border-radius:999px;font-size:13px;margin-right:8px}
  h2{font-size:22px;color:#0f172a;margin:26px 0 12px;border-left:5px solid #14b8a6;padding-left:12px}
  .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:12px}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px;text-align:center}
  .card-name{font-weight:700;font-size:16px} .card-meta{font-size:13px;color:#64748b;margin:6px 0}
  .card-price{font-size:20px;font-weight:700;color:#0284c7} .card-status{margin-top:8px;font-size:13px;color:#047857}
  table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:14px}
  th{background:#0f172a;color:#fff;text-align:left;padding:10px 12px}
  td{padding:9px 12px;border-bottom:1px solid #e2e8f0}
  tr:nth-child(even) td{background:#f8fafc}
  .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:12px}
  .stat{background:#f0f9ff;border:1px solid #bae6fd;border-radius:14px;padding:16px;text-align:center}
  .stat b{display:block;font-size:30px;color:#0284c7} .stat span{font-size:14px;color:#64748b}
  .cols{display:grid;grid-template-columns:2fr 1fr;gap:20px}
  .panel{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:18px}
  .panel h3{margin:0 0 10px;font-size:17px}
  .panel img{width:180px;height:180px;image-rendering:pixelated;display:block;margin:0 auto 10px}
  ul{margin:0;padding-left:20px;font-size:14px;line-height:1.8}
  footer{margin-top:26px;text-align:center;color:#64748b;font-size:14px}
</style></head><body>
<header>
  <h1>🧺 WASHCONNECT — หลักฐานผลการทำงาน</h1>
  <p>ระบบเครื่องซักผ้าส่วนกลางคอนโดมิเนียม · CE306 Mini Project</p>
  <div class="badges">
    <span class="badge">PostgreSQL Ce 306</span>
    <span class="badge">Node.js API</span>
    <span class="badge">QR จำลอง (DEMO)</span>
    <span class="badge">Cloudflare Tunnel</span>
  </div>
</header>

<h2>1. สถานะตู่ซักผ้าทั้งระบบ (${state.machines.length} ตู้)</h2>
<div class="grid">${machineCards}</div>

<h2>2. สรุปการใช้งานวันที่ ${esc(history.date)}</h2>
<div class="stats">
  <div class="stat"><b>${history.summary.count}</b><span>ครั้งที่ซักสำเร็จ</span></div>
  <div class="stat"><b>${history.summary.cancelled}</b><span>ครั้งที่ยกเลิก</span></div>
  <div class="stat"><b>${history.summary.income}</b><span>รายได้ (บาท)</span></div>
  <div class="stat"><b>${residents.residents.length}</b><span>ลูกบ้านในระบบ</span></div>
</div>

<h2>3. ประวัติการจอง / usage_history</h2>
<table><thead><tr><th>เวลาเริ่ม</th><th>ตู้</th><th>ห้อง</th><th>ลูกบ้าน</th><th>ระยะเวลา</th><th>ค่าซัก</th><th>ชำระ</th><th>สถานะ</th></tr></thead>
<tbody>${rows}</tbody></table>

<h2>4. ข้อมูลสนับสนุน</h2>
<div class="cols">
  <div>
    <div class="panel"><h3>ตัวอย่างลูกบ้าน (รหัสไม่ซ้ำกัน)</h3>
      <table><thead><tr><th>ห้อง</th><th>ชื่อ</th><th>รหัส</th></tr></thead><tbody>${residentRows}</tbody></table>
    </div>
    <div class="panel" style="margin-top:14px"><h3>สรุปแยกตามตู้</h3><ul>${byMachine}</ul></div>
  </div>
  <div class="panel">
    <h3>QR จำลองสำหรับชำระเงิน</h3>
    <img src="${qr.qr}" alt="QR DEMO">
    <div style="text-align:center;font-size:13px;color:#92400e;font-weight:600">
      ทดสอบเท่านั้น ห้ามโอนเงิน
    </div>
  </div>
</div>

<footer>สร้างจากข้อมูลจริงผ่าน REST API · ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}<br>
GitHub: https://github.com/Phraewa04/Ce306</footer>
</body></html>`;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'evidence.html'), html, 'utf8');
  console.log('evidence.html created:', path.join(OUT_DIR, 'evidence.html'));
  console.log('machines:', state.machines.length, 'history:', history.items.length, 'residents:', residents.residents.length);
})();
