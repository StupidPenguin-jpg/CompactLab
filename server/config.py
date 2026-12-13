# -*- coding: utf-8 -*-
"""项目路径与运行配置。所有可写目录都放在 E 盘项目内。"""
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = BASE_DIR / "web"
UPLOAD_DIR = BASE_DIR / "uploads"
OUTPUT_DIR = BASE_DIR / "output"
MODEL_DIR = BASE_DIR / "models"
SAMPLE_DIR = BASE_DIR / "samples"
TMP_DIR = BASE_DIR / ".tmp"

for folder in (WEB_DIR, UPLOAD_DIR, OUTPUT_DIR, MODEL_DIR, SAMPLE_DIR, TMP_DIR):
    folder.mkdir(parents=True, exist_ok=True)

HOST = "127.0.0.1"
PORT = 8765

# 允许上传的最大体积（500MB），课程演示足够
MAX_UPLOAD_BYTES = 500 * 1024 * 1024

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
AUDIO_EXTS = {".wav", ".flac", ".mp3", ".ogg", ".oga", ".m4a", ".aac"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v"}
