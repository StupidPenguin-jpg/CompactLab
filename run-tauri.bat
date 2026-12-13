@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
npm run dev
pause
