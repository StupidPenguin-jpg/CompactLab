# -*- coding: utf-8 -*-
"""准备 CompactLab 运行所需的本地模型权重。

用法：
    python tools/prepare_models.py
    python tools/prepare_models.py --asr-dir <本地语音模型目录>

说明：
1. 自动从国内镜像 hf-mirror.com 下载 Qwen2.5-1.5B-Instruct（约 3 GB，支持断点续传）
2. 可选通过 --asr-dir 或环境变量 COMPACTLAB_ASR_DIR 复制 Paraformer ASR 与 Silero VAD 模型（约 79 MB）

模型权重体积较大，不包含在 50 MB 课程提交压缩包中；换机器运行时执行本脚本即可恢复完整模式。
未下载权重时，压缩实验、参数扫描选档、指令压缩与课程知识库问答仍可离线正常运行。
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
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

ASR_FILES = {
    "asr/model.int8.onnx": ROOT / "models" / "asr" / "model.int8.onnx",
    "asr/tokens.txt": ROOT / "models" / "asr" / "tokens.txt",
    "vad/silero_vad.onnx": ROOT / "models" / "vad" / "silero_vad.onnx",
}


def prepare_asr(asr_src: Path | None) -> None:
    missing: list[tuple[str, Path]] = []
    for rel, dst in ASR_FILES.items():
        if dst.exists():
            print(f"[ASR] 已存在 {dst.relative_to(ROOT)}")
            continue
        if asr_src is not None:
            candidates = [asr_src / rel, asr_src / Path(rel).name]
            found = next((c for c in candidates if c.is_file()), None)
            if found is not None:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(found, dst)
                print(f"[ASR] 已复制 {found} -> {dst.relative_to(ROOT)}")
                continue
        missing.append((rel, dst))

    if missing:
        print("[ASR] 尚未放置离线语音模型（文字输入与知识库问答不受影响）：")
        for _, dst in missing:
            print(f"      - {dst.relative_to(ROOT)}")
        print("      如需启用语音输入，请将课程实验模型放入上述路径，或运行：")
        print("      python tools/prepare_models.py --asr-dir <你的模型目录>")


def download_llm_file(name: str) -> None:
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="准备 CompactLab 离线大模型与语音识别权重")
    parser.add_argument(
        "--asr-dir",
        default=os.environ.get("COMPACTLAB_ASR_DIR", ""),
        help="本地 Paraformer / Silero VAD 模型所在目录（也可通过环境变量 COMPACTLAB_ASR_DIR 指定）",
    )
    parser.add_argument(
        "--skip-llm",
        action="store_true",
        help="跳过 Qwen2.5-1.5B 下载，仅检查/复制语音模型",
    )
    args = parser.parse_args(argv)

    asr_src = Path(args.asr_dir).expanduser() if args.asr_dir.strip() else None
    prepare_asr(asr_src)

    if not args.skip_llm:
        for name in FILES:
            try:
                download_llm_file(name)
            except Exception as exc:  # noqa: BLE001
                print(f"[LLM] {name} 下载失败：{exc}")
                return 1

    print("模型检查/准备完成。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
