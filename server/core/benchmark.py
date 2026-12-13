# -*- coding: utf-8 -*-
"""批量参数实验：为报告生成压缩率 / 质量曲线。"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from core.audio import compress_audio
from core.media import compress_image
from core.video import compress_video

IMAGE_QUALITIES = [20, 40, 60, 80, 90, 100]
AUDIO_BITRATES = [64, 96, 128, 192, 320]
VIDEO_CRFS = [18, 23, 28, 33, 38]


def _cleanup(result: dict[str, Any]) -> None:
    out_path = result.get("output_path")
    if out_path:
        try:
            Path(out_path).unlink(missing_ok=True)
        except OSError:
            pass


def run_benchmark(src: str, kind: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []

    if kind == "image":
        for quality in IMAGE_QUALITIES:
            result = compress_image(src, "jpeg", quality=quality, subsampling=2)
            _cleanup(result)
            items.append({
                "label": f"Q{quality}",
                "param": quality,
                "unit": "质量",
                "output_size": result["output_size"],
                "ratio": result["ratio"],
                "psnr": result.get("psnr"),
                "ssim": result.get("ssim"),
                "elapsed_ms": result["elapsed_ms"],
            })
    elif kind == "audio":
        for bitrate in AUDIO_BITRATES:
            result = compress_audio(src, "mp3", bitrate=bitrate)
            _cleanup(result)
            items.append({
                "label": f"{bitrate}k",
                "param": bitrate,
                "unit": "kbps",
                "output_size": result["output_size"],
                "ratio": result["ratio"],
                "snr": result.get("snr"),
                "bitrate": result.get("bitrate"),
                "elapsed_ms": result["elapsed_ms"],
            })
    elif kind == "video":
        for crf in VIDEO_CRFS:
            result = compress_video(src, "h264", crf=crf, preset="veryfast", scale="original")
            _cleanup(result)
            items.append({
                "label": f"CRF{crf}",
                "param": crf,
                "unit": "CRF",
                "output_size": result["output_size"],
                "ratio": result["ratio"],
                "psnr": result.get("psnr"),
                "ssim": result.get("ssim"),
                "bitrate": result.get("bitrate"),
                "elapsed_ms": result["elapsed_ms"],
            })
    else:
        raise ValueError(f"不支持的批量实验类型: {kind}")

    return {"kind": kind, "items": items}
