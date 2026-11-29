// สร้าง QR ถาวรสำหรับสไลด์ / Canva ใหม่ (ชี้ไป GitHub Pages — ไม่มีวันหมดอายุ)
// Usage: node update-slide-qr.js
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');

const root = __dirname;
const PERMANENT_URL = 'https://phraewa04.github.io/Ce306/wash/';

(async () => {
  await QRCode.toFile(path.join(root, 'WASHCONNECT-QR.png'), PERMANENT_URL, {
    errorCorrectionLevel: 'H',
    margin: 4,
    width: 1000,
    color: { dark: '#0f172aff', light: '#ffffffff' }
  });

  const svg = (await QRCode.toString(PERMANENT_URL, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 4,
    width: 360,
    color: { dark: '#0f172aff', light: '#ffffffff' }
  })).trim();

  const htmlPath = path.join(root, 'presentation.html');
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*?<\/svg>/, () => svg);
  html = html.replace(/(<div class="urlbox">)[^<]*(<\/div>)/, `$1${PERMANENT_URL}$2`);
  fs.writeFileSync(htmlPath, html, 'utf8');

  console.log('QR ถาวรอัปเดตแล้ว →', PERMANENT_URL);
  console.log('ไฟล์สำหรับ Canva:', path.join(root, 'WASHCONNECT-QR.png'));
  console.log('หมายเหตุ: ถ้า restart tunnel ให้รัน update-permanent-url.ps1 แทนครับ');
})();
