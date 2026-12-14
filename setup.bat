@echo off
setlocal
chcp 65001 >nul
title CompactLab - 一键环境初始化

set "ROOT=%~dp0"
if not exist "%ROOT%.tmp" mkdir "%ROOT%.tmp" >nul 2>&1
set "TEMP=%ROOT%.tmp"
set "TMP=%ROOT%.tmp"

set "BASE_PY="
if defined COMPACTLAB_PYTHON (
    set "BASE_PY="%COMPACTLAB_PYTHON%""
) else (
    where python >nul 2>&1
    if not errorlevel 1 (
        set "BASE_PY=python"
    ) else (
        where py >nul 2>&1
        if not errorlevel 1 (
            set "BASE_PY=py -3"
        )
    )
)

if not defined BASE_PY (
    echo [错误] 未找到 Python，请先安装 Python 3.10+（安装时勾选 Add Python to PATH）。
    pause
    exit /b 1
)

if not exist "%ROOT%.venv\Scripts\python.exe" (
    echo [1/2] 正在当前目录创建独立虚拟环境 .venv ...
    %BASE_PY% -m venv "%ROOT%.venv"
    if errorlevel 1 (
        echo [错误] 创建虚拟环境失败。
        pause
        exit /b 1
    )
) else (
    echo [1/2] 已检测到本地虚拟环境 .venv，跳过创建。
)

echo [2/2] 正在安装运行依赖（优先使用清华源）...
"%ROOT%.venv\Scripts\python.exe" -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple -r "%ROOT%requirements.txt"
if errorlevel 1 (
    echo [提示] 镜像安装未完全成功，尝试使用默认源重试...
    "%ROOT%.venv\Scripts\python.exe" -m pip install -r "%ROOT%requirements.txt"
    if errorlevel 1 (
        echo [错误] 依赖安装失败，请检查网络连接后重试。
        pause
        exit /b 1
    )
)

echo.
echo 初始化完成！
echo - 直接双击 run.bat 即可启动网页版（压缩实验、参数扫描、算法演示、知识库问答均开箱可用）
echo - 如需启用本地 Qwen 自由对话模型，可额外执行：.venv\Scripts\python.exe tools\prepare_models.py
pause
