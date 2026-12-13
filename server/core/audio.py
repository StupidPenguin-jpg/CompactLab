# -*- coding: utf-8 -*-
"""音频压缩：FFmpeg 编码，FFmpeg 解码做波形与信噪比分析。"""
from __future__ import annotations

import math
import subprocess
import time
from pathlib import Path
from typing import Any

import numpy as np

from core.media import file_size, new_output_path, safe_stem

CREATE_NO_WINDOW = 0x08000000


def ffmpeg_exe() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def _run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=CREATE_NO_WINDOW,
    )


def decode_mono(path: str, sample_rate: int = 16000) -> np.ndarray:
    """用 FFmpeg 把任意音频解码成单声道 float32。"""
    cmd = [
        ffmpeg_exe(), "-v", "error", "-i", path,
        "-f", "f32le", "-ac", "1", "-ar", str(sample_rate), "-",
    ]
    proc = _run(cmd)
    if proc.returncode != 0:
        raise ValueError(proc.stderr.decode("utf-8", "ignore").strip().splitlines()[-1] or "音频解码失败")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def waveform_points(samples: np.ndarray, buckets: int = 800) -> list[float]:
    if samples.size == 0:
        return []
    chunk = max(1, samples.size // buckets)
    out: list[float] = []
    for i in range(0, samples.size, chunk):
        seg = samples[i:i + chunk]
        if seg.size == 0:
            continue
        peak = float(np.max(np.abs(seg)))
        out.append(min(1.0, peak))
        if len(out) >= buckets:
            break
    return [round(v, 4) for v in out]


def _align_signals(original: np.ndarray, decoded: np.ndarray, sample_rate: int) -> tuple[np.ndarray, np.ndarray]:
    """用互相关对齐编码器延迟，仅取重叠区间计算误差。"""
    n = min(original.size, decoded.size)
    if n < 256:
        return original[:n], decoded[:n]
    max_lag = min(int(sample_rate * 0.25), n // 4)
    if max_lag <= 0:
        return original[:n], decoded[:n]

    win_len = min(n - 2 * max_lag, int(sample_rate * 2.0))
    if win_len < 256:
        return original[:n], decoded[:n]

    from scipy.signal import correlate
    a_seg = original[max_lag:max_lag + win_len]
    b_seg = decoded[:win_len + 2 * max_lag]
    corr = correlate(b_seg, a_seg, mode="valid")
    lag = int(np.argmax(corr)) - max_lag

    if lag > 0:
        decoded = decoded[lag:]
    elif lag < 0:
        original = original[-lag:]

    m = min(original.size, decoded.size)
    trim = min(int(sample_rate * 0.05), m // 10)
    if m - 2 * trim >= 256:
        return original[trim:m - trim], decoded[trim:m - trim]
    return original[:m], decoded[:m]


def _snr(original: np.ndarray, decoded: np.ndarray, sample_rate: int = 44100) -> float | None:
    """对齐编码器延迟后估算 SNR；完全一致时返回 None（无损）。"""
    if original.size == 0 or decoded.size == 0:
        return None
    a, b = _align_signals(original, decoded, sample_rate)
    if a.size == 0:
        return None
    noise = float(np.mean((a - b) ** 2))
    signal = float(np.mean(a ** 2))
    if noise <= 1e-12:
        return None
    if signal <= 1e-12:
        return 0.0
    return round(10.0 * math.log10(signal / noise), 2)


def _audio_info(path: str) -> dict[str, Any]:
    import soundfile as sf
    try:
        meta = sf.info(path)
        return {
            "duration": round(meta.duration, 3),
            "sample_rate": meta.samplerate,
            "channels": meta.channels,
            "format": meta.format,
            "subtype": meta.subtype,
        }
    except Exception:
        # m4a/aac 等 libsndfile 读不了的格式，用解码后的采样数推算
        samples = decode_mono(path, 16000)
        return {
            "duration": round(samples.size / 16000, 3),
            "sample_rate": 16000,
            "channels": 1,
            "format": Path(path).suffix.lstrip(".").upper(),
            "subtype": "",
        }


def compress_audio(
    src: str,
    fmt: str,
    bitrate: int = 128,
    quality: int = 5,
    compression_level: int = 5,
    source_name: str | None = None,
) -> dict[str, Any]:
    fmt = fmt.lower()
    if fmt not in ("mp3", "flac", "ogg", "wav"):
        raise ValueError(f"不支持的音频格式: {fmt}")

    info = _audio_info(src)
    original_size = file_size(src)
    if fmt == "mp3":
        tag = f"mp3_{bitrate}k"
    elif fmt == "flac":
        tag = f"flac_l{compression_level}"
    elif fmt == "ogg":
        tag = f"ogg_q{quality}"
    else:
        tag = "wav"
    name_base = source_name or src
    dst = new_output_path(name_base, tag, f".{fmt}")
    download_name = f"{safe_stem(name_base)}_{tag}.{fmt}"

    cmd = [ffmpeg_exe(), "-y", "-v", "error", "-i", src, "-vn"]
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", f"{int(bitrate)}k"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac", "-compression_level", str(int(compression_level))]
    elif fmt == "ogg":
        cmd += ["-c:a", "libvorbis", "-q:a", str(int(quality))]
    else:
        cmd += ["-c:a", "pcm_s16le"]
    cmd.append(str(dst))

    started = time.perf_counter()
    proc = _run(cmd)
    if proc.returncode != 0 or not dst.exists():
        dst.unlink(missing_ok=True)
        message = proc.stderr.decode("utf-8", "ignore").strip().splitlines()
        raise ValueError(message[-1] if message else "音频编码失败")
    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

    snr_rate = min(48000, max(16000, int(info.get("sample_rate") or 44100)))
    original_pcm = decode_mono(src, snr_rate)
    decoded_pcm = decode_mono(str(dst), snr_rate)
    snr = _snr(original_pcm, decoded_pcm, snr_rate)
    out_info = _audio_info(str(dst))
    compressed_size = file_size(dst)
    duration = out_info.get("duration") or info.get("duration") or 0
    ratio = 1.0 - (compressed_size / original_size) if original_size else 0.0
    out_bitrate = round((compressed_size * 8) / duration / 1000, 1) if duration else 0.0

    return {
        "output_path": str(dst),
        "output_name": dst.name,
        "download_name": download_name,
        "output_size": compressed_size,
        "original_size": original_size,
        "ratio": round(ratio, 4),
        "bitrate": out_bitrate,
        "duration": round(duration, 3),
        "sample_rate": out_info.get("sample_rate"),
        "channels": out_info.get("channels"),
        "snr": snr,
        "lossless": fmt in ("flac", "wav") and snr is None,
        "elapsed_ms": elapsed_ms,
        "waveform": waveform_points(original_pcm),
        "waveform_out": waveform_points(decoded_pcm),
    }
