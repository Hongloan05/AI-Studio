@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Run setup.bat to install and build Kanji AI Studio.
  exit /b 1
)
echo Open Kanji AI Studio at http://127.0.0.1:3001
call npm run start
