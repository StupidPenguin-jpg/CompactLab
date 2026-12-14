# -*- coding: utf-8 -*-
"""CompactLab 核心模块与 API 回归测试。"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SERVER_DIR = ROOT / "server"
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import main as server_main  # noqa: E402
from core.audio import _snr  # noqa: E402
from core.media import compress_image, kind_of  # noqa: E402
from llm.engine import extract_action, rule_action  # noqa: E402
from llm.knowledge import retrieve  # noqa: E402


class TestCoreAndApi(unittest.TestCase):
    def test_kind_of(self) -> None:
        self.assertEqual(kind_of("photo.JPG"), "image")
        self.assertEqual(kind_of("clip.mp4"), "video")
        self.assertEqual(kind_of("voice.flac"), "audio")
        self.assertIsNone(kind_of("notes.txt"))

    def test_audio_snr_alignment(self) -> None:
        sr = 44100
        t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
        # 使用扫频信号（非周期），验证互相关能精确对齐 576 采样点编码器延迟
        orig = (0.5 * np.sin(2 * np.pi * (200.0 + 1800.0 * t) * t)).astype(np.float32)
        delayed = np.concatenate([np.zeros(576, dtype=np.float32), orig[:-576]])
        snr = _snr(orig, delayed, sr)
        self.assertIsNone(snr)

        noisy = delayed + 0.02 * np.sin(2 * np.pi * 1200.0 * t).astype(np.float32)
        snr_noisy = _snr(orig, noisy, sr)
        self.assertIsNotNone(snr_noisy)
        self.assertGreater(snr_noisy, 20.0)

    def test_compress_image_formats(self) -> None:
        sample = ROOT / "samples" / "demo.jpg"
        if not sample.exists():
            self.skipTest("缺少 samples/demo.jpg")
        for fmt, kw in (("jpeg", {"quality": 80}), ("webp", {"lossless": True}), ("png", {"compress_level": 6})):
            res = compress_image(str(sample), fmt, **kw)
            out = Path(res["output_path"])
            try:
                self.assertTrue(out.exists())
                self.assertGreater(res["output_size"], 0)
                self.assertIn("ssim", res)
            finally:
                out.unlink(missing_ok=True)

        named = compress_image(str(sample), "jpeg", quality=80, source_name="我的封面.png")
        named_out = Path(named["output_path"])
        try:
            self.assertEqual(named["download_name"], "我的封面_jpeg_q80.jpg")
        finally:
            named_out.unlink(missing_ok=True)

    def test_llm_helpers_and_sanitize(self) -> None:
        act = rule_action("请帮我把这张图压成质量 75 的 jpeg", "image")
        self.assertEqual(act, {"action": "compress", "format": "jpeg", "quality": 75})
        act_sub = rule_action("用 4:4:4 压成质量 88 的 jpeg", "image")
        self.assertEqual(act_sub, {"action": "compress", "format": "jpeg", "quality": 88, "subsampling": 0})
        self.assertEqual(
            rule_action("把当前文件压成质量八十的 j p e g", "image"),
            {"action": "compress", "format": "jpeg", "quality": 80},
        )
        self.assertEqual(
            rule_action("把当前文件压成码率一百二十八的 m p 3", "audio"),
            {"action": "compress", "format": "mp3", "bitrate": 128},
        )
        self.assertEqual(
            rule_action("把这张图压成无损 webp", "image"),
            {"action": "compress", "format": "webp", "lossless": True},
        )
        self.assertIsNone(rule_action("不要压缩成 jpeg", "image"))
        self.assertIsNone(rule_action("为什么 jpeg 是有损压缩", "image"))

        parsed = extract_action('好的 ```json\n{"action":"compress","format":"webp","quality":90}\n```')
        self.assertEqual(parsed, {"action": "compress", "format": "webp", "quality": 90})

        clean = server_main._sanitize_action(
            {"action": "compress", "format": "jpeg", "quality": 150, "subsampling": 0}, "image"
        )
        self.assertEqual(clean, {"action": "compress", "format": "jpeg", "quality": 100, "subsampling": 0})
        self.assertIsNone(server_main._sanitize_action({"action": "compress", "format": "mp3"}, "image"))

        chunks = retrieve("4:2:0 色度抽样是什么", top_k=2)
        self.assertTrue(any("色度抽样" in c["title"] for c in chunks))
        chunks_snr = retrieve("音频压缩里的 SNR 是什么意思", top_k=2)
        self.assertTrue(any("SNR" in c["title"] for c in chunks_snr))

    def test_cache_stats_and_keep_output(self) -> None:
        stats = server_main.cache_stats()
        self.assertTrue(stats["ok"])
        self.assertIsInstance(stats["count"], int)
        self.assertIsInstance(stats["bytes"], int)

    def test_contradicts_guardrail(self) -> None:
        self.assertTrue(server_main._contradicts("PNG 是一种有损压缩格式。"))
        self.assertFalse(server_main._contradicts("PNG 是无损格式，调色板量化会引入有损误差。"))
        self.assertTrue(server_main._contradicts("JPEG 属于无损压缩。"))

    def test_api_health_and_image_compress(self) -> None:
        health = server_main.health()
        self.assertTrue(health["ok"])

        sample = ROOT / "samples" / "demo.jpg"
        if not sample.exists():
            self.skipTest("缺少示例图片")
        sample_resp = server_main.load_sample("image")
        self.assertTrue(sample_resp["ok"])
        file_id = sample_resp["file"]["id"]

        data = server_main.compress({"file_id": file_id, "format": "jpeg", "quality": 82})
        self.assertTrue(data["ok"])
        out_name = data["result"]["output_name"]
        out_file = ROOT / "output" / out_name
        try:
            self.assertTrue(out_file.exists())
        finally:
            out_file.unlink(missing_ok=True)

    def test_chat_rule_and_result_context(self) -> None:
        resp = server_main.chat({
            "messages": [{"role": "user", "content": "请帮我把当前文件压成质量 80 的 jpeg"}],
            "context": {"kind": "image", "file": {"name": "demo.jpg", "kind": "image", "size": 1000}},
        })
        self.assertTrue(resp["ok"])
        self.assertEqual(resp["action"], {"action": "compress", "format": "jpeg", "quality": 80})

        mismatch = server_main.chat({
            "messages": [{"role": "user", "content": "把当前文件压成 JPEG"}],
            "context": {"kind": "audio", "file": {"name": "demo.wav", "kind": "audio", "size": 50000}},
        })
        self.assertTrue(mismatch["ok"])
        self.assertIsNone(mismatch["action"])
        self.assertIn("不能输出", mismatch["reply"])

        snr_q = server_main.chat({
            "messages": [{"role": "user", "content": "音频压缩里的 SNR 是什么意思？"}],
            "context": {
                "kind": "audio",
                "file": {"name": "demo.wav", "kind": "audio", "size": 50000},
                "result": {"output_size": 12000, "ratio": 0.76, "snr": 28.4, "elapsed_ms": 120},
            },
        })
        self.assertTrue(snr_q["ok"])
        self.assertIn("信噪比", snr_q["reply"])

        h265_q = server_main.chat({
            "messages": [{"role": "user", "content": "H.264 和 H.265 有什么区别？"}],
            "context": {"kind": "video"},
        })
        self.assertTrue(h265_q["ok"])
        self.assertIn("H.265", h265_q["reply"])

        orig_status = server_main.llm_engine.status
        try:
            server_main.llm_engine.status = lambda: {"status": "idle", "loaded": False, "available": False}
            fb = server_main.chat({
                "messages": [{"role": "user", "content": "你好，请问今天天气怎么样？"}],
                "context": {"kind": "image"},
            })
            self.assertTrue(fb["ok"])
            self.assertTrue(fb.get("fallback"))
            self.assertIn("prepare_models.py", fb["reply"])
        finally:
            server_main.llm_engine.status = orig_status

        ctx_text = server_main._context_text({
            "file": {"name": "demo.wav", "kind": "audio", "size": 50000},
            "result": {"output_size": 12000, "ratio": 0.76, "snr": 28.4, "elapsed_ms": 120},
        })
        self.assertIn("SNR 28.4 dB", ctx_text)

        advice_resp = server_main.chat({
            "messages": [{"role": "user", "content": "请结合刚才的参数扫描数据帮我推荐档位"}],
            "context": {
                "kind": "image",
                "file": {"name": "demo.jpg", "kind": "image", "size": 464305},
                "benchmark": {
                    "source": "demo.jpg",
                    "kind": "image",
                    "items": [
                        {"label": "Q20", "param": 20, "output_size": 144482, "ratio": 0.6888, "psnr": 29.19, "ssim": 0.9033},
                        {"label": "Q80", "param": 80, "output_size": 427500, "ratio": 0.0793, "psnr": 42.55, "ssim": 0.9954},
                        {"label": "Q100", "param": 100, "output_size": 1009663, "ratio": -1.1746, "psnr": 47.23, "ssim": 0.9994},
                    ],
                },
            },
        })
        self.assertTrue(advice_resp["ok"])
        self.assertIn("Q80", advice_resp["reply"])
        self.assertIn("Q100", advice_resp["reply"])
        self.assertEqual(
            advice_resp["suggested_action"],
            {"action": "compress", "format": "jpeg", "quality": 80, "subsampling": 2},
        )
        self.assertEqual(
            advice_resp["suggested_meta"],
            {"source": "benchmark", "fixedKeys": ["subsampling"]},
        )


if __name__ == "__main__":
    unittest.main()
