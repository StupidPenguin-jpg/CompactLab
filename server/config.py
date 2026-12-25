# -*- coding: utf-8 -*-
"""项目路径与运行配置。优先使用项目内目录；安装到只读目录时自动回退到用户数据目录。"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = BASE_DIR / "web"
MODEL_DIR = BASE_DIR / "models"
SAMPLE_DIR = BASE_DIR / "samples"


def _resolve_data_root(base: Path) -> Path:
    custom = os.environ.get("COMPACTLAB_DATA_DIR", "").strip()
    if custom:
        return Path(custom)
    probe_dir = base / ".tmp"
    probe_file = probe_dir / f".write_probe_{os.getpid()}"
    try:
        probe_dir.mkdir(parents=True, exist_ok=True)
        probe_file.write_bytes(b"ok")
        probe_file.unlink(missing_ok=True)
        return base
    except OSError:
        local = os.environ.get("LOCALAPPDATA") or str(Path.home())
        return Path(local) / "CompactLab"


DATA_DIR = _resolve_data_root(BASE_DIR)
UPLOAD_DIR = DATA_DIR / "uploads"
OUTPUT_DIR = DATA_DIR / "output"
TMP_DIR = DATA_DIR / ".tmp"

for folder in (UPLOAD_DIR, OUTPUT_DIR, TMP_DIR):
    folder.mkdir(parents=True, exist_ok=True)
for folder in (WEB_DIR, MODEL_DIR, SAMPLE_DIR):
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass

HOST = os.environ.get("COMPACTLAB_HOST", "127.0.0.1")
try:
    PORT = int(os.environ.get("COMPACTLAB_PORT", "8765"))
except ValueError:
    PORT = 8765

# 允许上传的最大体积（500MB），课程演示足够
MAX_UPLOAD_BYTES = 500 * 1024 * 1024

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
AUDIO_EXTS = {".wav", ".flac", ".mp3", ".ogg", ".oga", ".m4a", ".aac"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v"}
