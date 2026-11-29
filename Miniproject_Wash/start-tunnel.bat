@echo off
title MiniProject_Wash - Cloudflare Quick Tunnel
echo ============================================================
echo  MiniProject_Wash - Quick Tunnel
echo  Forwarding  trycloudflare.com  --^>  localhost:3000
echo ============================================================
echo.
echo  Keep this window OPEN while testing on your phone.
echo  The URL is TEMPORARY and changes every time you restart.
echo  It is also saved to: C:\Users\prawa\cloudflared\tunnel.log
echo.
powershell -NoProfile -Command "& 'C:\Users\prawa\cloudflared\cloudflared.exe' tunnel --url http://localhost:3000 --no-autoupdate 2>&1 | Tee-Object -FilePath 'C:\Users\prawa\cloudflared\tunnel.log'"
pause
