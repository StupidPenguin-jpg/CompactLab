# CompactLab · 多媒体压缩实验室

面向《多媒体技术》课程的教学案例：把无损/有损压缩从公式变成可操作、可对比、可提问的实验。

- 图片：PNG / JPEG / WebP，支持滑块与并排双模式对比、实时查看体积变化 / PSNR / SSIM 与直接下载
- 音频：WAV / FLAC / MP3 / OGG，对称波形对比、互相关对齐 SNR
- 视频：H.264 / H.265，CRF / preset / 分辨率可调，真实编码进度，单次解码同步计算 PSNR/SSIM
- 实验台内置「极限体积 / 均衡推荐 / 高保真」三档快捷预设
- 算法实验室：RLE / Huffman / LZ77 / 信息熵（支持本地文件字节熵分析）
- AI 学伴：默认常驻右侧分栏（可随时折叠/展开），集成「全档位参数扫描 + 双轴曲线 + 一键应用推荐 + CSV 导出」，内置本地 Qwen2.5-1.5B、课程知识库与 Silero VAD + Paraformer 语音输入

## 快速开始（网页版）

```bat
:: 1. 首次准备模型（ASR 79MB + Qwen 约 3GB）
E:\Dev\venvs\compactlab\Scripts\python.exe tools\prepare_models.py

:: 2. 启动
run.bat
```

浏览器打开 <http://127.0.0.1:8765>。

微课页默认播放 `samples/lesson.mp4`（拉特兰之雨 1080p，约 8MB）；换视频时直接替换同名文件即可。

## 快速开始（Tauri 桌面版）

```bat
npm install
npm run dev
```

Tauri 会先检查 8765 端口；如果没有后端，会自动拉起 `E:\Dev\venvs\compactlab\Scripts\python.exe server\main.py`，再打开桌面窗口。关闭窗口时会结束它自己启动的后端进程。

首次 `npm run dev` 需要编译 Rust，时间较长；之后启动很快。打包：

```bat
npm run build
```

注意：`npm run build` 只打包 Tauri 外壳，Python 后端、模型和 FFmpeg 仍在项目环境中。换机器演示前按“模型说明”和 `requirements.txt` 准备环境；课程提交以源码 + 启动脚本为准。

## 环境

- Windows 10/11，WebView2
- Python 3.13，虚拟环境 `E:\Dev\venvs\compactlab`
- 依赖见 `requirements.txt`
- FFmpeg 由 `imageio-ffmpeg` 自带，包含 libx264 / libx265 / NVENC
- 语音识别：sherpa-onnx paraformer + silero VAD
- 本地大模型：Qwen2.5-1.5B-Instruct（transformers + CUDA）

## 模型说明

模型体积较大，不放入提交压缩包：

| 模型 | 位置 | 大小 | 来源 |
| --- | --- | --- | --- |
| paraformer ASR | `models/asr/` | 79 MB | 课程语音实验 |
| silero VAD | `models/vad/` | 0.6 MB | 课程语音实验 |
| Qwen2.5-1.5B | `models/llm/Qwen2.5-1.5B-Instruct/` | 约 3 GB | hf-mirror |

换机器演示时运行 `tools/prepare_models.py`，或手动复制上述目录。

## 目录

```text
compactlab/
├─ server/            FastAPI 后端：压缩、指标、算法、LLM、ASR/VAD
├─ web/               前端：微课、压缩实验台、算法实验室、常驻 AI 学伴（含扫描选档）
├─ src-tauri/         Tauri 2 桌面外壳（自动拉起/结束后端）
├─ tests/             核心压缩、指标与接口单元测试
├─ models/            ASR / VAD / Qwen（不入提交包）
├─ samples/           演示素材
├─ tools/             模型准备等脚本
├─ run.bat            网页版启动脚本（优先检测 COMPACTLAB_PYTHON / .venv）
└─ requirements.txt
```

## 回归测试

```bat
E:\Dev\venvs\compactlab\Scripts\python.exe -m unittest discover -s tests -v
```

## 使用提示

- 如果浏览器仍显示旧页面，按 `Ctrl + F5` 强制刷新；Tauri 关闭窗口后重新打开即可。服务端已对 HTML/CSS/JS 设置 `no-store`。
- AI 学伴默认常驻右侧（可点击右上角随时收起/展开），启动后会在后台自动加载本地模型，约 10–15 秒；加载期间压缩与扫描选档功能均不受影响。
- 语音输入需要麦克风权限；浏览器地址必须是 `127.0.0.1` 或 `localhost`。
- H.265 能否在页面里播放取决于系统 HEVC 扩展；指标仍会正常计算，建议演示时用 H.264。
- 若 8765 端口被占用，先关闭占用程序；Tauri 不会重复启动后端。

## 制作

StupidPenguin-jpg
