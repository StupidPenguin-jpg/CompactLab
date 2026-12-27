# CompactLab

本地离线运行的多媒体压缩交互工具，支持图片、音频、视频压缩对比、基础无损算法演示以及可选本地 AI 学伴。

## 主要功能

- **图片压缩**：JPEG / PNG / WebP，支持全局拖拽、`Ctrl+V` 粘贴截图、按目标选档、滑块/并排 100%–600% 同步缩放对比与 PSNR / SSIM 计算
- **音频压缩**：MP3 / OGG / FLAC / WAV，支持压缩前后双波形叠画、双播放器试听与延迟对齐 SNR 计算
- **视频压缩**：H.264 / H.265，支持后台进度条、分辨率调整与左右双画面对比
- **算法演示**：交互演示 RLE、Huffman 编码树、LZ77 滑动窗口以及文本/本地文件字节信息熵
- **AI 学伴（可选）**：支持多档位参数扫描与折线对比、课程知识库问答、中文口语压缩指令；放入模型权重后可启用本地 Qwen2.5-1.5B 与离线语音识别

## 快速运行

需要 Python 3.10+：

```bat
setup.bat
run.bat
```

启动后自动打开 `http://127.0.0.1:8765`。不下载大模型权重时，压缩、扫描、算法演示与课程知识库问答均可直接使用。

可选启用本地 Qwen2.5-1.5B 模型（约 3 GB）：

```bat
.venv\Scripts\python.exe tools\prepare_models.py
```

可选启动 Tauri 桌面窗口（需 Node.js + Rust）：

```bat
npm install
npm run dev
```

## 测试

```bat
python -m unittest discover -s tests -v
```
