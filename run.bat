@echo off
setlocal
chcp 65001 >nul
title CompactLab - 多媒体压缩实验室

set "ROOT=%~dp0"
if not exist "%ROOT%.tmp" mkdir "%ROOT%.tmp" >nul 2>&1
set "TEMP=%ROOT%.tmp"
set "TMP=%ROOT%.tmp"
if not defined COMPACTLAB_PORT set "COMPACTLAB_PORT=8765"

set "PY_EXE=%COMPACTLAB_PYTHON%"
if not defined PY_EXE if exist "%ROOT%.venv\Scripts\python.exe" set "PY_EXE=%ROOT%.venv\Scripts\python.exe"
if not defined PY_EXE if exist "%ROOT%venv\Scripts\python.exe" set "PY_EXE=%ROOT%venv\Scripts\python.exe"
if not defined PY_EXE if exist "E:\Dev\venvs\compactlab\Scripts\python.exe" set "PY_EXE=E:\Dev\venvs\compactlab\Scripts\python.exe"

set "PY_CMD="
if defined PY_EXE (
    set "PY_CMD="%PY_EXE%""
) else (
    where python >nul 2>&1
    if not errorlevel 1 (
        set "PY_CMD=python"
    ) else (
        where py >nul 2>&1
        if not errorlevel 1 (
            set "PY_CMD=py -3"
        )
    )
)

if not defined PY_CMD (
    echo [错误] 未检测到可用的 Python 环境。
    echo 请先安装 Python 3.10+，或双击 setup.bat 初始化项目环境。
    pause
    exit /b 1
)

%PY_CMD% -c "import fastapi, uvicorn, PIL, numpy, scipy, soundfile, cv2, imageio_ffmpeg" >nul 2>&1
if errorlevel 1 (
    echo [提示] 当前 Python 环境缺少运行依赖。
    echo 请先双击 setup.bat 自动安装依赖，或手动执行：
    echo     pip install -r requirements.txt
    pause
    exit /b 1
)

echo CompactLab 启动中：http://127.0.0.1:%COMPACTLAB_PORT%
echo 提示：关闭本窗口即可停止本地服务。
if not "%COMPACTLAB_NO_BROWSER%"=="1" (
    start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%COMPACTLAB_PORT%"
)

cd /d "%ROOT%server"
%PY_CMD% main.py
pause
