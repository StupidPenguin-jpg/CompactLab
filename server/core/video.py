# -*- coding: utf-8 -*-
"""视频压缩：FFmpeg 编码，带进度回调；同分辨率时计算 PSNR/SSIM。"""
from __future__ import annotations

import re
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

import cv2

from core.media import file_size, new_output_path, safe_stem

CREATE_NO_WINDOW = 0x08000000
ProgressCb = Callable[[float], None] | None


def ffmpeg_exe() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def _run(cmd: list[str], progress_cb: ProgressCb = None, duration: float = 0.0) -> subprocess.CompletedProcess:
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
    )
    last = 0.0
    if proc.stdout is not None:
        for raw in proc.stdout:
            line = raw.decode("utf-8", "ignore").strip()
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    us = int(line.split("=", 1)[1])
                    ratio = (us / 1_000_000 / duration) if duration > 0 else 0.0
                    ratio = max(0.0, min(1.0, ratio))
                    if progress_cb and ratio > last:
                        last = ratio
                        progress_cb(ratio)
                except ValueError:
                    pass
            elif line == "progress=end" and progress_cb:
                progress_cb(1.0)
    stderr = proc.stderr.read() if proc.stderr is not None else b""
    code = proc.wait()
    return subprocess.CompletedProcess(cmd, code, b"", stderr)


def _video_info(path: str) -> dict[str, Any]:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise ValueError("无法读取视频文件")
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    cap.release()
    return {
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "frames": int(frames),
        "duration": round(frames / fps, 3) if fps > 0 else 0.0,
    }


def _metrics_both(src: str, dst: str) -> tuple[float | None, float | None]:
    """单次解码同时计算 PSNR 与 SSIM，避免重复解码两遍视频。"""
    filt = "[0:v]split=2[a1][a2];[1:v]split=2[b1][b2];[a1][b1]psnr;[a2][b2]ssim"
    cmd = [ffmpeg_exe(), "-v", "info", "-i", src, "-i", dst, "-lavfi", filt, "-f", "null", "-"]
    proc = subprocess.run(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
    )
    text = proc.stderr.decode("utf-8", "ignore")
    psnr: float | None = None
    ssim: float | None = None
    psnr_match = re.search(r"average:([0-9.]+|inf)", text)
    if psnr_match:
        psnr = None if psnr_match.group(1) == "inf" else round(float(psnr_match.group(1)), 2)
    ssim_match = re.search(r"All:([0-9.]+)", text)
    if ssim_match:
        ssim = round(float(ssim_match.group(1)), 5)
    return psnr, ssim


def compress_video(
    src: str,
    fmt: str,
    crf: int = 23,
    preset: str = "medium",
    scale: str = "original",
    progress_cb: ProgressCb = None,
    source_name: str | None = None,
) -> dict[str, Any]:
    fmt = fmt.lower()
    if fmt not in ("h264", "h265"):
        raise ValueError(f"不支持的视频编码: {fmt}")

    info = _video_info(src)
    original_size = file_size(src)
    duration = info["duration"] or 0.0
    tag = f"{fmt}_crf{crf}"
    name_base = source_name or src
    dst = new_output_path(name_base, tag, ".mp4")
    download_name = f"{safe_stem(name_base)}_{tag}.mp4"

    cmd = [ffmpeg_exe(), "-y", "-v", "error", "-i", src, "-c:v"]
    cmd += ["libx264" if fmt == "h264" else "libx265"]
    cmd += ["-crf", str(int(crf)), "-preset", str(preset), "-pix_fmt", "yuv420p"]

    scaled = False
    if scale and scale != "original":
        try:
            target = int(scale)
        except ValueError:
            target = 0
        if target and info["width"] > target:
            cmd += ["-vf", f"scale={target}:-2"]
            scaled = True

    if fmt == "h264":
        cmd += ["-movflags", "+faststart"]
    else:
        cmd += ["-tag:v", "hvc1"]
    cmd += ["-c:a", "aac", "-b:a", "128k", "-progress", "pipe:1", "-nostats", str(dst)]

    started = time.perf_counter()
    proc = _run(cmd, progress_cb, duration)
    if proc.returncode != 0 or not dst.exists():
        dst.unlink(missing_ok=True)
        message = proc.stderr.decode("utf-8", "ignore").strip().splitlines()
        raise ValueError(message[-1] if message else "视频编码失败")
    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    if progress_cb:
        progress_cb(1.0)

    out_info = _video_info(str(dst))
    compressed_size = file_size(dst)
    ratio = 1.0 - (compressed_size / original_size) if original_size else 0.0
    out_duration = out_info.get("duration") or duration
    bitrate = round((compressed_size * 8) / out_duration / 1000, 1) if out_duration else 0.0

    psnr = ssim = None
    note = ""
    if scaled or out_info.get("width") != info.get("width"):
        note = "分辨率已改变，跳过 PSNR/SSIM（需要在相同尺寸下比较）"
    else:
        psnr, ssim = _metrics_both(src, str(dst))

    return {
        "output_path": str(dst),
        "output_name": dst.name,
        "download_name": download_name,
        "output_size": compressed_size,
        "original_size": original_size,
        "ratio": round(ratio, 4),
        "bitrate": bitrate,
        "duration": round(out_duration, 3),
        "width": out_info.get("width"),
        "height": out_info.get("height"),
        "fps": out_info.get("fps"),
        "psnr": psnr,
        "ssim": ssim,
        "note": note,
        "elapsed_ms": elapsed_ms,
    }
