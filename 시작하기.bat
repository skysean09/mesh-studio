@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20 이상이 필요합니다. https://nodejs.org 에서 설치해 주세요.
  pause
  exit /b 1
)
echo.
echo  MESH Codex Studio
 echo  브라우저: http://127.0.0.1:4177
 echo  종료하려면 이 창에서 Ctrl+C
 echo.
start "" "http://127.0.0.1:4177"
node server.js
pause
