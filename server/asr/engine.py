# -*- coding: utf-8 -*-
"""sherpa-onnx paraformer 离线语音识别封装。"""
from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

import numpy as np

BASE_DIR = Path(__file__).resolve().parents[2]
ASR_DIR = BASE_DIR / "models" / "asr"
VAD_MODEL = BASE_DIR / "models" / "vad" / "silero_vad.onnx"


class AsrEngine:
    def __init__(self) -> None:
        self._recognizer = None
        self._lock = threading.Lock()
        self._error: str | None = None

    def status(self) -> dict[str, Any]:
        return {
            "loaded": self._recognizer is not None,
            "model": str(ASR_DIR / "model.int8.onnx"),
            "available": (ASR_DIR / "model.int8.onnx").exists() and (ASR_DIR / "tokens.txt").exists(),
            "vad": VAD_MODEL.exists(),
            "error": self._error,
        }

    def load(self) -> None:
        if self._recognizer is not None:
            return
        with self._lock:
            if self._recognizer is not None:
                return
            try:
                import sherpa_onnx
                model = ASR_DIR / "model.int8.onnx"
                tokens = ASR_DIR / "tokens.txt"
                if not model.exists() or not tokens.exists():
                    raise FileNotFoundError("未找到 paraformer 模型文件")
                self._recognizer = sherpa_onnx.OfflineRecognizer.from_paraformer(
                    paraformer=str(model),
                    tokens=str(tokens),
                    num_threads=2,
                    sample_rate=16000,
                    feature_dim=80,
                    decoding_method="greedy_search",
                )
                self._error = None
            except Exception as exc:  # noqa: BLE001
                self._error = str(exc)
                raise

    def _trim_silence(self, samples: np.ndarray) -> np.ndarray:
        """若 silero_vad.onnx 可用，裁剪首尾静音，保留有效语音片段。"""
        if not VAD_MODEL.exists() or samples.size < 3200:
            return samples
        try:
            import sherpa_onnx
            cfg = sherpa_onnx.VadModelConfig(
                silero_vad=sherpa_onnx.SileroVadModelConfig(
                    model=str(VAD_MODEL),
                    threshold=0.35,
                    min_silence_duration=0.35,
                    min_speech_duration=0.15,
                    window_size=512,
                ),
                sample_rate=16000,
            )
            vad = sherpa_onnx.VoiceActivityDetector(cfg, buffer_size_in_seconds=30)
            vad.accept_waveform(samples)
            vad.flush()
            chunks: list[np.ndarray] = []
            while not vad.empty():
                seg = np.asarray(vad.front.samples, dtype=np.float32)
                if seg.size:
                    chunks.append(seg)
                vad.pop()
            if chunks:
                return np.concatenate(chunks)
        except Exception:  # noqa: BLE001
            pass
        return samples

    def transcribe(self, samples: np.ndarray) -> dict[str, Any]:
        self.load()
        assert self._recognizer is not None
        samples = np.asarray(samples, dtype=np.float32)
        if samples.ndim > 1:
            samples = samples.mean(axis=1)
        if samples.size < 1600:
            return {"text": "", "elapsed_ms": 0.0, "engine": "sherpa-onnx paraformer"}
        started = time.perf_counter()
        voiced = self._trim_silence(samples)
        with self._lock:
            stream = self._recognizer.create_stream()
            stream.accept_waveform(16000, voiced)
            self._recognizer.decode_stream(stream)
            text = stream.result.text.strip()
        return {
            "text": text,
            "elapsed_ms": round((time.perf_counter() - started) * 1000, 1),
            "engine": "sherpa-onnx paraformer",
        }


asr_engine = AsrEngine()
