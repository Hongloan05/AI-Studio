@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 goto :node_missing
node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 18 ? 0 : 1)"
if errorlevel 1 goto :node_missing
where npm.cmd >nul 2>nul
if errorlevel 1 goto :node_missing
call npm ci
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
echo Setup complete. Run start.bat and open http://127.0.0.1:3001
exit /b 0

:node_missing
echo Install Node.js 22.18 or newer with npm, then rerun setup.bat.
exit /b 1
