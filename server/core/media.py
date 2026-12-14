# -*- coding: utf-8 -*-
"""媒体探测、图片压缩与质量指标。"""
from __future__ import annotations

import math
import os
import re
import shutil
import sys
import time
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
from PIL import Image, ImageOps
from scipy.ndimage import gaussian_filter

from config import IMAGE_EXTS, AUDIO_EXTS, VIDEO_EXTS, OUTPUT_DIR


# ---------------------------------------------------------------- 基础工具

SUBPROCESS_FLAGS: dict[str, Any] = {"creationflags": 0x08000000} if sys.platform == "win32" else {}


@lru_cache(maxsize=1)
def ffmpeg_exe() -> str:
    """优先使用 imageio-ffmpeg 自带二进制，缺失时回退到系统 PATH 中的 ffmpeg。"""
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        found = shutil.which("ffmpeg")
        if found:
            return found
        raise RuntimeError("未找到 FFmpeg，请安装 imageio-ffmpeg 或将 ffmpeg 加入系统 PATH")


def kind_of(path: str | Path) -> str | None:
    ext = Path(path).suffix.lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in VIDEO_EXTS:
        return "video"
    return None


def safe_stem(name: str, limit: int = 60) -> str:
    stem = Path(name).stem
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", stem).strip(" .")
    if not stem:
        stem = "media"
    return stem[:limit]


def new_output_path(source: str, tag: str, ext: str) -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    short = uuid.uuid4().hex[:6]
    filename = f"{safe_stem(source)}_{tag}_{stamp}_{short}{ext}"
    return OUTPUT_DIR / filename


def file_size(path: str | Path) -> int:
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


# ---------------------------------------------------------------- 探测

def probe_media(path: str, kind: str) -> dict[str, Any]:
    info: dict[str, Any] = {
        "kind": kind,
        "size": file_size(path),
        "name": Path(path).name,
    }
    if kind == "image":
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im)
            info.update({
                "width": im.width,
                "height": im.height,
                "mode": im.mode,
                "format": (im.format or Path(path).suffix.lstrip(".")).upper(),
            })
    elif kind == "audio":
        try:
            meta = sf.info(path)
            info.update({
                "duration": round(meta.duration, 3),
                "sample_rate": meta.samplerate,
                "channels": meta.channels,
                "frames": meta.frames,
                "format": meta.format,
                "subtype": meta.subtype,
            })
        except Exception:
            # m4a/aac 等 libsndfile 不支持的容器先给基础信息，压缩时由 FFmpeg 处理
            info.update({
                "duration": None,
                "sample_rate": None,
                "channels": None,
                "format": Path(path).suffix.lstrip(".").upper(),
                "subtype": "",
            })
    elif kind == "video":
        import cv2
        cap = cv2.VideoCapture(path)
        try:
            if not cap.isOpened():
                raise ValueError("无法读取视频文件")
            fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
            frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        finally:
            cap.release()
        duration = frames / fps if fps > 0 else 0.0
        info.update({
            "width": width,
            "height": height,
            "fps": round(fps, 3),
            "frames": int(frames),
            "duration": round(duration, 3),
            "format": Path(path).suffix.lstrip(".").upper(),
        })
    return info


# ---------------------------------------------------------------- 图片指标

def _rgb_array(image: Image.Image) -> np.ndarray:
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        image = image.convert("RGBA")
        background = Image.new("RGBA", image.size, (255, 255, 255, 255))
        image = Image.alpha_composite(background, image)
    return np.asarray(image.convert("RGB"), dtype=np.float64)


def image_metrics(original: Image.Image, compressed: Image.Image) -> dict[str, float]:
    a = _rgb_array(original)
    b = _rgb_array(compressed)
    if a.shape != b.shape:
        b_img = Image.fromarray(b.astype(np.uint8)).resize((a.shape[1], a.shape[0]), Image.Resampling.BICUBIC)
        b = np.asarray(b_img, dtype=np.float64)

    mse = float(np.mean((a - b) ** 2))
    if mse <= 1e-12:
        psnr = float("inf")
    else:
        psnr = 10.0 * math.log10((255.0 ** 2) / mse)

    # 灰度亮度通道上的 SSIM（高斯窗，标准参数）
    ya = a @ np.array([0.299, 0.587, 0.114])
    yb = b @ np.array([0.299, 0.587, 0.114])
    sigma = 1.5
    mu_a = gaussian_filter(ya, sigma)
    mu_b = gaussian_filter(yb, sigma)
    mu_a2, mu_b2, mu_ab = mu_a ** 2, mu_b ** 2, mu_a * mu_b
    sig_a2 = gaussian_filter(ya * ya, sigma) - mu_a2
    sig_b2 = gaussian_filter(yb * yb, sigma) - mu_b2
    sig_ab = gaussian_filter(ya * yb, sigma) - mu_ab
    c1 = (0.01 * 255) ** 2
    c2 = (0.03 * 255) ** 2
    ssim_map = ((2 * mu_ab + c1) * (2 * sig_ab + c2)) / (
        (mu_a2 + mu_b2 + c1) * (sig_a2 + sig_b2 + c2)
    )
    ssim = float(np.mean(ssim_map))

    return {
        "psnr": None if math.isinf(psnr) else round(psnr, 2),
        "ssim": round(ssim, 5),
        "mse": round(mse, 4),
    }


# ---------------------------------------------------------------- 图片压缩

def compress_image(
    src: str,
    fmt: str,
    quality: int = 85,
    lossless: bool = False,
    method: int = 4,
    compress_level: int = 6,
    palette_colors: int = 0,
    subsampling: int = 2,
    source_name: str | None = None,
) -> dict[str, Any]:
    fmt = fmt.lower()
    if fmt not in ("jpeg", "png", "webp"):
        raise ValueError(f"不支持的图片格式: {fmt}")

    original_size = file_size(src)
    ext = {"jpeg": ".jpg", "png": ".png", "webp": ".webp"}[fmt]
    if fmt == "png":
        tag = f"png_l{compress_level}_p{palette_colors}" if palette_colors and int(palette_colors) > 0 else f"png_l{compress_level}"
    elif fmt == "webp" and lossless:
        tag = "webp_lossless"
    else:
        tag = f"{fmt}_q{quality}"
    name_base = source_name or src
    dst = new_output_path(name_base, tag, ext)
    download_name = f"{safe_stem(name_base)}_{tag}{ext}"

    with Image.open(src) as raw:
        image = ImageOps.exif_transpose(raw)
        started = time.perf_counter()

        if fmt == "jpeg":
            work = image.convert("RGB")
            work.save(
                dst, "JPEG",
                quality=int(quality),
                optimize=True,
                progressive=True,
                subsampling=int(subsampling),
            )
        elif fmt == "webp":
            if image.mode not in ("RGB", "RGBA"):
                has_alpha = "A" in image.getbands() or image.mode == "P"
                image = image.convert("RGBA" if has_alpha else "RGB")
            image.save(
                dst, "WEBP",
                quality=int(quality),
                lossless=bool(lossless),
                method=int(method),
            )
        else:  # png
            work = image
            if palette_colors and int(palette_colors) > 0:
                colors = max(2, min(256, int(palette_colors)))
                work = work.convert("RGBA") if "A" in work.getbands() else work.convert("RGB")
                work = work.quantize(colors=colors, method=Image.Quantize.MEDIANCUT)
            work.save(dst, "PNG", optimize=True, compress_level=int(compress_level))
            if work is not image:
                work.close()

        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    compressed_size = file_size(dst)
    with Image.open(src) as a_raw, Image.open(dst) as b_raw:
        metrics = image_metrics(ImageOps.exif_transpose(a_raw), b_raw)
        out_width, out_height = b_raw.width, b_raw.height
        out_mode = b_raw.mode

    ratio = 1.0 - (compressed_size / original_size) if original_size else 0.0
    bpp = (compressed_size * 8) / (out_width * out_height) if out_width and out_height else 0.0

    return {
        "output_path": str(dst),
        "output_name": dst.name,
        "download_name": download_name,
        "output_size": compressed_size,
        "original_size": original_size,
        "ratio": round(ratio, 4),
        "bpp": round(bpp, 3),
        "width": out_width,
        "height": out_height,
        "mode": out_mode,
        "elapsed_ms": elapsed_ms,
        **metrics,
    }
