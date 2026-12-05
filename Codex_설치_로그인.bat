@echo off
chcp 65001 >nul
where npm >nul 2>&1
if errorlevel 1 (
 echo Node.js가 필요합니다. https://nodejs.org 에서 설치해 주세요.
 pause
 exit /b 1
)
echo Codex CLI 설치를 시작합니다.
call npm install -g @openai/codex@latest
if errorlevel 1 (
 echo 설치에 실패했습니다. 인터넷 연결과 npm 권한을 확인하세요.
 pause
 exit /b 1
)
echo.
echo ChatGPT 계정으로 Codex에 로그인하세요. API KEY 로그인은 선택하지 마세요.
call codex login
call codex login status
pause
