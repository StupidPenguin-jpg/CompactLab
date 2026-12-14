# -*- coding: utf-8 -*-
"""本地 Qwen2.5-1.5B 推理封装。"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parents[2]
MODEL_DIR = BASE_DIR / "models" / "llm" / "Qwen2.5-1.5B-Instruct"

SYSTEM_PROMPT = """你是 CompactLab 的多媒体压缩助教，名字叫“小压”。用简洁、准确的中文回答，必要时给一个具体数字例子。
你熟悉：无损压缩与有损压缩、PNG/JPEG/WebP、FLAC/MP3/OGG、H.264/H.265、CRF、PSNR、SSIM、Huffman、LZ77、RLE、信息熵。

下面是课程知识库检索到的事实，回答概念问题必须以它为准，不得与之冲突：
{knowledge}

当前实验上下文（可能为空）：
{context}

规则：
1. 用户只是提问、解释概念时，直接用中文回答，不要输出 JSON。事实以课程知识库为准。
2. 用户明确要求对“当前文件”执行压缩时，只输出一个 JSON 对象，不要输出解释文字，格式：
{{"action":"compress","format":"jpeg","quality":80}}
格式必须是当前媒体类型支持的：
- 图片：jpeg / png / webp，参数 quality(1-100)、subsampling(0=4:4:4/1=4:2:2/2=4:2:0)、compress_level(0-9)、palette_colors(0/64/128/256)、lossless(true/false)、method(0-6)
- 音频：mp3 / flac / ogg / wav，参数 bitrate(64/96/128/192/320)、compression_level(0-8)、quality(0-10)
- 视频：h264 / h265，参数 crf(0-51)、preset(veryfast/medium/slow)、scale(original/1920/1280/854)
3. 如果用户要求压缩但没有载入文件，提醒他先载入文件或点“示例”或“用示例试试”。
4. 不要编造压缩结果数字；需要结果时让用户先执行压缩。
5. 描述实验结果时统一说“体积变化”，不要用负的“压缩率”。体积变化为负表示文件变小，为正表示文件变大。
"""


class LLMEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._load_lock = threading.Lock()
        self._model = None
        self._tokenizer = None
        self._status = "idle"
        self._error: str | None = None
        self._device = ""

    @staticmethod
    def _weights_exist() -> bool:
        return any(
            (MODEL_DIR / name).exists()
            for name in ("model.safetensors", "model.safetensors.index.json", "pytorch_model.bin")
        )

    def status(self) -> dict[str, Any]:
        return {
            "status": self._status,
            "loaded": self._model is not None,
            "available": self._weights_exist(),
            "device": self._device,
            "path": str(MODEL_DIR),
            "error": self._error,
        }

    def load(self) -> None:
        if self._model is not None:
            return
        with self._load_lock:
            if self._model is not None:
                return
            self._status = "loading"
            self._error = None
            try:
                import torch
                from transformers import AutoModelForCausalLM, AutoTokenizer

                if not MODEL_DIR.exists():
                    raise FileNotFoundError(f"模型目录不存在：{MODEL_DIR}")

                self._tokenizer = AutoTokenizer.from_pretrained(str(MODEL_DIR), trust_remote_code=True)
                use_cuda = torch.cuda.is_available()
                kwargs: dict[str, Any] = {"attn_implementation": "sdpa"}
                if use_cuda:
                    kwargs["device_map"] = "auto"
                try:
                    model = AutoModelForCausalLM.from_pretrained(
                        str(MODEL_DIR),
                        dtype=torch.float16 if use_cuda else torch.float32,
                        **kwargs,
                    )
                except (TypeError, ImportError):
                    kwargs.pop("device_map", None)
                    model = AutoModelForCausalLM.from_pretrained(
                        str(MODEL_DIR),
                        torch_dtype=torch.float16 if use_cuda else torch.float32,
                        **kwargs,
                    )
                    if use_cuda:
                        model = model.to("cuda")
                model.eval()
                self._model = model
                self._device = str(getattr(model, "device", "cuda" if use_cuda else "cpu"))
                self._status = "ready"
            except Exception as exc:  # noqa: BLE001
                self._status = "error"
                self._error = str(exc)
                raise

    def chat(self, messages: list[dict[str, str]], context: str = "", knowledge: str = "") -> str:
        self.load()
        import torch

        assert self._tokenizer is not None and self._model is not None
        system = SYSTEM_PROMPT.format(
            context=context or "（尚未载入文件）",
            knowledge=knowledge or "（通用知识，按你的理解回答）",
        )
        chat = [{"role": "system", "content": system}]
        for item in messages[-10:]:
            role = item.get("role")
            content = str(item.get("content") or "")
            if role in ("user", "assistant") and content:
                chat.append({"role": role, "content": content})

        prompt = self._tokenizer.apply_chat_template(chat, tokenize=False, add_generation_prompt=True)
        inputs = self._tokenizer(prompt, return_tensors="pt").to(self._model.device)
        with self._lock:
            with torch.inference_mode():
                output = self._model.generate(
                    **inputs,
                    max_new_tokens=320,
                    do_sample=True,
                    temperature=0.2,
                    top_p=0.85,
                    repetition_penalty=1.05,
                    pad_token_id=self._tokenizer.eos_token_id,
                )
        generated = output[0][inputs["input_ids"].shape[-1]:]
        return self._tokenizer.decode(generated, skip_special_tokens=True).strip()


def extract_action(text: str) -> dict[str, Any] | None:
    """从模型输出里提取压缩动作 JSON。"""
    patterns = [
        r"```(?:json)?\s*(\{.*?\})\s*```",
        r"(\{[^{}]*\"action\"[^{}]*\})",
    ]
    for pattern in patterns:
        for match in re.findall(pattern, text, flags=re.S):
            try:
                obj = json.loads(match)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict) and obj.get("action") == "compress":
                return obj
    return None


def strip_action(text: str) -> str:
    cleaned = re.sub(r"```(?:json)?\s*\{.*?\}\s*```", "", text, flags=re.S)
    cleaned = re.sub(r"\{[^{}]*\"action\"[^{}]*\}", "", cleaned, flags=re.S)
    cleaned = cleaned.strip()
    return cleaned or "好的，正在按你的要求压缩。"


_CN_DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def _cn_to_int(token: str) -> int | None:
    """将简单中文口语数字（如 八十、一百二十八、二十八）转为整数。"""
    token = token.strip()
    if not token:
        return None
    if token.isdigit():
        return int(token)
    total = 0
    num = 0
    seen = False
    for ch in token:
        if ch in _CN_DIGITS:
            num = _CN_DIGITS[ch]
            seen = True
        elif ch == "十":
            total += (num or 1) * 10
            num = 0
            seen = True
        elif ch == "百":
            total += (num or 1) * 100
            num = 0
            seen = True
        else:
            return None
    return total + num if seen else None


def _normalize_spoken_text(text: str) -> str:
    """规范化语音识别常见分词（如 j p e g / m p 3 / c r f）。"""
    out = re.sub(r"(?<=[a-zA-Z0-9])\s+(?=[a-zA-Z0-9])", "", text)
    return out


def rule_action(text: str, kind: str | None) -> dict[str, Any] | None:
    """模型没按格式输出时的保底解析，保证演示能跑。"""
    if not kind:
        return None
    text = _normalize_spoken_text(text)
    if re.search(r"(不要|别|不用|无需|取消).{0,8}(压缩|压|转|编码)", text):
        return None
    if re.search(r"(为什么|什么是|解释|原理|区别|怎么|如何|介绍|讲讲|是什么)", text):
        return None
    if not re.search(r"(压缩|压一下|压成|转成|导出|编码|压到)", text):
        return None

    lowered = text.lower()
    fmt = None
    if "webp" in lowered:
        fmt = "webp"
    elif "png" in lowered:
        fmt = "png"
    elif "jpeg" in lowered or "jpg" in lowered:
        fmt = "jpeg"
    elif "flac" in lowered:
        fmt = "flac"
    elif "ogg" in lowered:
        fmt = "ogg"
    elif "wav" in lowered:
        fmt = "wav"
    elif "mp3" in lowered:
        fmt = "mp3"
    elif "h.265" in lowered or "h265" in lowered or "hevc" in lowered:
        fmt = "h265"
    elif "h.264" in lowered or "h264" in lowered or "avc" in lowered:
        fmt = "h264"
    if fmt is None:
        return None

    num_pat = r"(\d{1,3}|[零〇一二两三四五六七八九十百]{1,6})"
    action: dict[str, Any] = {"action": "compress", "format": fmt}
    if kind == "image":
        num = re.search(rf"(?:质量|quality)\s*[:：]?\s*{num_pat}", text, flags=re.I)
        if num and (val := _cn_to_int(num.group(1))) is not None:
            action["quality"] = max(1, min(100, val))
        if fmt == "jpeg":
            sub = re.search(r"4\s*[:：比]\s*([24])\s*[:：比]\s*([024])", text)
            if sub:
                pair = (sub.group(1), sub.group(2))
                if pair == ("4", "4"):
                    action["subsampling"] = 0
                elif pair == ("2", "2"):
                    action["subsampling"] = 1
                elif pair == ("2", "0"):
                    action["subsampling"] = 2
        if fmt == "webp" and "无损" in text:
            action["lossless"] = True
        if fmt == "png":
            pal = re.search(r"(64|128|256)\s*色", text)
            if pal:
                action["palette_colors"] = int(pal.group(1))
    elif kind == "audio":
        num = re.search(rf"(?:码率|bitrate)\s*[:：]?\s*{num_pat}", text, flags=re.I)
        if num and (val := _cn_to_int(num.group(1))) is not None:
            action["bitrate"] = val
    else:
        num = re.search(rf"crf\s*[:：]?\s*{num_pat}", text, flags=re.I)
        if num and (val := _cn_to_int(num.group(1))) is not None:
            action["crf"] = max(0, min(51, val))
        if "1080p" in lowered:
            action["scale"] = "1920"
        elif "720p" in lowered:
            action["scale"] = "1280"
        elif "480p" in lowered:
            action["scale"] = "854"
    return action


engine = LLMEngine()
