# -*- coding: utf-8 -*-
"""准备 CompactLab 运行所需的模型。

用法：
    E:\\Dev\\venvs\\compactlab\\Scripts\\python.exe tools\\prepare_models.py

内容：
1. 从课程实验目录复制 paraformer ASR 与 silero VAD 模型（约 79MB）
2. 从 hf-mirror 下载 Qwen2.5-1.5B-Instruct 权重（约 3GB，支持断点续传）

模型体积较大，不放入提交压缩包；换机器演示时先运行本脚本。
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
ASR_SRC = Path(r"E:\TASK\Multimedia\2026.10.30\pad_app\models")
LLM_DIR = ROOT / "models" / "llm" / "Qwen2.5-1.5B-Instruct"
BASE_URL = "https://hf-mirror.com/Qwen/Qwen2.5-1.5B-Instruct/resolve/main/"
FILES = [
    "config.json",
    "generation_config.json",
    "merges.txt",
    "tokenizer.json",
    "tokenizer_config.json",
    "vocab.json",
    "model.safetensors",
]
MODEL_BYTES = 3087467144


def copy_asr() -> None:
    mapping = {
        "asr/model.int8.onnx": ROOT / "models" / "asr" / "model.int8.onnx",
        "asr/tokens.txt": ROOT / "models" / "asr" / "tokens.txt",
        "vad/silero_vad.onnx": ROOT / "models" / "vad" / "silero_vad.onnx",
    }
    for rel, dst in mapping.items():
        src = ASR_SRC / rel
        if dst.exists():
            print(f"[ASR] 已存在 {dst.name}")
            continue
        if src.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            print(f"[ASR] 复制 {rel} -> {dst}")
        else:
            print(f"[ASR] 缺少 {src}，请手动放置到 {dst}")


def download(name: str) -> None:
    dst = LLM_DIR / name
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and (name != "model.safetensors" or dst.stat().st_size == MODEL_BYTES):
        print(f"[LLM] 已存在 {name} ({dst.stat().st_size / 1024 / 1024:.1f} MB)")
        return

    offset = dst.stat().st_size if dst.exists() else 0
    headers = {"Range": f"bytes={offset}-"} if offset else {}
    url = BASE_URL + name
    print(f"[LLM] 下载 {name}，从 {offset / 1024 / 1024:.1f} MB 开始")
    with requests.get(url, headers=headers, stream=True, timeout=60, allow_redirects=True) as resp:
        resp.raise_for_status()
        mode = "ab" if offset and resp.status_code == 206 else "wb"
        total = int(resp.headers.get("Content-Length", 0)) + (offset if mode == "ab" else 0)
        done = offset
        with dst.open(mode) as fh:
            for chunk in resp.iter_content(1024 * 1024):
                if not chunk:
                    continue
                fh.write(chunk)
                done += len(chunk)
                if total:
                    pct = done / total * 100
                    if int(pct) % 5 == 0:
                        print(f"\r[LLM] {name} {pct:5.1f}%  {done / 1024 / 1024:.0f} MB", end="")
        print()


def main() -> int:
    copy_asr()
    for name in FILES:
        try:
            download(name)
        except Exception as exc:  # noqa: BLE001
            print(f"[LLM] {name} 下载失败：{exc}")
            return 1
    print("模型准备完成。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
