# อัปเดตปลายทางในหน้า redirect ของ GitHub Pages ให้ตรงกับ tunnel ล่าสุด
# รันหลัง restart cloudflared ทุกครั้ง — QR ที่แจกไปไม่ต้องเปลี่ยน
$ErrorActionPreference = 'Stop'

$log = 'C:\Users\prawa\cloudflared\tunnel.log'
$fs = [System.IO.File]::Open($log, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
$reader = New-Object System.IO.StreamReader($fs, $true)
$text = $reader.ReadToEnd()
$reader.Close()
$matches = [regex]::Matches($text, 'https://[\w-]+\.trycloudflare\.com')
if (-not $matches.Count) { throw 'ยังไม่พบ URL tunnel ใน log' }
$url = $matches[$matches.Count - 1].Value

$html = @"
<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WASHCONNECT — กำลังเปิดแอป</title>
<meta http-equiv="refresh" content="0;url=$url">
<script>location.replace('$url');</script>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
       font-family:'Segoe UI',Tahoma,sans-serif;background:linear-gradient(135deg,#0f172a,#0369a1);color:#fff}
  .box{text-align:center;padding:32px}
  h1{font-size:34px;margin:0 0 12px}
  p{font-size:18px;color:#bae6fd;margin-bottom:24px}
  a{display:inline-block;padding:12px 22px;background:#fff;color:#0369a1;border-radius:999px;
    text-decoration:none;font-weight:700}
</style>
</head>
<body>
  <div class="box">
    <h1>🧺 WASHCONNECT</h1>
    <p>กำลังเปิดแอป...</p>
    <a href="$url">แตะที่นี่ถ้าไม่เปิดอัตโนมัติ</a>
  </div>
</body>
</html>
"@

$enc = New-Object System.Text.UTF8Encoding($false)
$repoPages = 'C:\Users\prawa\OneDrive\เอกสาร\GitHub\Ce306\wash\index.html'
$workPages  = 'C:\Users\prawa\Ce306Pages\wash\index.html'
foreach ($p in @($repoPages, $workPages)) {
  if (Test-Path (Split-Path $p)) { [System.IO.File]::WriteAllText($p, $html, $enc) }
}

$git = 'C:\Program Files\Microsoft Visual Studio\18\Enterprise\Common7\IDE\CommonExtensions\Microsoft\TeamFoundation\Team Explorer\Git\cmd\git.exe'
$repo = 'C:\Users\prawa\OneDrive\เอกสาร\GitHub\Ce306'
& $git -C $repo add wash/index.html
& $git -C $repo commit -m "Update WASHCONNECT redirect target" 2>&1 | Out-Null
& $git -C $repo push origin main 2>&1 | Out-Null

Write-Host "อัปเดตปลายทางแล้ว -> $url"
Write-Host "QR ถาวร https://phraewa04.github.io/Ce306/wash/ ใช้ต่อได้เลย (ไม่ต้องทำ QR ใหม่)"