@echo off
chcp 65001 >nul
cd /d "%~dp0server"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"

set "PY_EXE=%COMPACTLAB_PYTHON%"
if not defined PY_EXE if exist "%~dp0.venv\Scripts\python.exe" set "PY_EXE=%~dp0.venv\Scripts\python.exe"
if not defined PY_EXE if exist "E:\Dev\venvs\compactlab\Scripts\python.exe" set "PY_EXE=E:\Dev\venvs\compactlab\Scripts\python.exe"
if not defined PY_EXE set "PY_EXE=python"

"%PY_EXE%" main.py
pause
