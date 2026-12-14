# -*- coding: utf-8 -*-
"""CompactLab 本地服务：静态页面 + 媒体压缩 API。"""
from __future__ import annotations

import atexit
import os
import re
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

# 让临时文件落在项目 .tmp 内，便于迁移且不污染系统盘
BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))

from config import (  # noqa: E402
    WEB_DIR, UPLOAD_DIR, OUTPUT_DIR, SAMPLE_DIR, TMP_DIR, HOST, PORT, MAX_UPLOAD_BYTES,
)
TMP_DIR.mkdir(parents=True, exist_ok=True)
tempfile.tempdir = str(TMP_DIR)
os.environ["TMPDIR"] = tempfile.tempdir
os.environ["TEMP"] = tempfile.tempdir
os.environ["TMP"] = tempfile.tempdir

from fastapi import FastAPI, File, HTTPException, UploadFile  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

from core.audio import compress_audio, decode_mono  # noqa: E402
from core.benchmark import run_benchmark  # noqa: E402
from core.media import compress_image, file_size, kind_of, probe_media  # noqa: E402
from core.video import compress_video  # noqa: E402
from asr.engine import asr_engine  # noqa: E402
from llm.engine import engine as llm_engine, extract_action, rule_action, strip_action  # noqa: E402
from llm.knowledge import retrieve, retrieve_scored  # noqa: E402

app = FastAPI(title="CompactLab", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def no_cache_frontend(request, call_next):
    """本地演示期间 HTML/CSS/JS 更新频繁，禁止浏览器缓存旧前端。"""
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith(("/css/", "/js/")):
        response.headers["Cache-Control"] = "no-store"
    return response

app.mount("/assets", StaticFiles(directory=str(WEB_DIR / "assets")), name="assets")
app.mount("/css", StaticFiles(directory=str(WEB_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(WEB_DIR / "js")), name="js")

UPLOADS: dict[str, dict[str, Any]] = {}

IMAGE_FORMATS = ["jpeg", "png", "webp"]
AUDIO_FORMATS = ["mp3", "flac", "ogg", "wav"]
VIDEO_FORMATS = ["h264", "h265"]

SAMPLE_FILES = {
    "image": "demo.jpg",
    "audio": "demo.wav",
    "video": "demo_720p_10s.mp4",
}

JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()
VIDEO_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="video-job")
atexit.register(lambda: VIDEO_EXECUTOR.shutdown(wait=False, cancel_futures=True))

MAX_UPLOAD_RECORDS = 30
MAX_JOB_RECORDS = 50


def _register_upload(record: dict[str, Any]) -> None:
    """记录上传文件；超过上限时淘汰最早的记录并删除其临时文件。"""
    UPLOADS[record["id"]] = record
    if len(UPLOADS) <= MAX_UPLOAD_RECORDS:
        return
    for old_id in list(UPLOADS)[:-MAX_UPLOAD_RECORDS]:
        old = UPLOADS.pop(old_id, None)
        if old is None:
            continue
        try:
            old_path = Path(old["path"])
            if old_path.is_file() and old_path.parent == UPLOAD_DIR:
                old_path.unlink(missing_ok=True)
        except OSError:
            pass


def _register_job(job_id: str, job: dict[str, Any]) -> bool:
    JOBS[job_id] = job
    if len(JOBS) <= MAX_JOB_RECORDS:
        return True
    for old_id in list(JOBS):
        if len(JOBS) <= MAX_JOB_RECORDS:
            break
        old = JOBS.get(old_id)
        if old and old.get("status") in ("done", "error"):
            JOBS.pop(old_id, None)
    if len(JOBS) > MAX_JOB_RECORDS:
        JOBS.pop(job_id, None)
        return False
    return True


@app.get("/")
def index() -> FileResponse:
    # 开发/演示期间页面更新频繁，禁止浏览器缓存 HTML，避免看到旧界面
    return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "app": "CompactLab",
        "version": "0.1.0",
        "formats": {"image": IMAGE_FORMATS, "audio": AUDIO_FORMATS, "video": VIDEO_FORMATS},
        "models": {
            "asr": (BASE.parent / "models" / "asr" / "model.int8.onnx").exists(),
            "vad": (BASE.parent / "models" / "vad" / "silero_vad.onnx").exists(),
            "llm": (BASE.parent / "models" / "llm" / "Qwen2.5-1.5B-Instruct" / "model.safetensors").exists(),
            "llm_loaded": llm_engine.status().get("loaded", False),
        },
    }


def _cache_targets(keep_output: str | None = None) -> list[Path]:
    """收集可安全清理的缓存文件：output 历史输出 + uploads 中非当前会话的残留 + .tmp 临时文件。"""
    active_paths: set[Path] = set()
    for rec in UPLOADS.values():
        try:
            active_paths.add(Path(rec["path"]).resolve())
        except OSError:
            pass
    keep_name = Path(keep_output).name if keep_output else ""
    targets: list[Path] = []
    for folder, check_active in ((OUTPUT_DIR, False), (UPLOAD_DIR, True), (TMP_DIR, False)):
        if not folder.exists():
            continue
        for item in folder.iterdir():
            if not item.is_file():
                continue
            if folder == OUTPUT_DIR and keep_name and item.name == keep_name:
                continue
            if check_active:
                try:
                    if item.resolve() in active_paths:
                        continue
                except OSError:
                    continue
            targets.append(item)
    return targets


@app.get("/api/cache/stats")
def cache_stats(keep_output: str | None = None) -> dict[str, Any]:
    targets = _cache_targets(keep_output=keep_output)
    total = sum(file_size(p) for p in targets)
    return {"ok": True, "count": len(targets), "bytes": total}


@app.post("/api/cache/clear")
def cache_clear(payload: dict[str, Any] | None = None) -> dict[str, Any]:
    keep = (payload or {}).get("keep_output") if isinstance(payload, dict) else None
    deleted = 0
    freed = 0
    for path in _cache_targets(keep_output=keep):
        sz = file_size(path)
        try:
            path.unlink(missing_ok=True)
            deleted += 1
            freed += sz
        except OSError:
            pass
    return {"ok": True, "deleted": deleted, "freed_bytes": freed}


@app.post("/api/upload")
async def upload(file: UploadFile = File(...)) -> dict[str, Any]:
    name = file.filename or "media"
    ext = Path(name).suffix.lower()
    kind = kind_of(name)
    if kind is None:
        raise HTTPException(400, f"暂不支持的文件类型：{ext or '未知'}")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    fid = uuid.uuid4().hex
    dest = UPLOAD_DIR / f"{fid}{ext}"
    written = 0
    try:
        with dest.open("wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "文件超过 500MB 限制")
                out.write(chunk)
    except HTTPException:
        dest.unlink(missing_ok=True)
        raise
    except Exception as exc:  # noqa: BLE001
        dest.unlink(missing_ok=True)
        raise HTTPException(500, f"保存上传文件失败：{exc}") from exc
    finally:
        await file.close()

    try:
        info = probe_media(str(dest), kind)
    except Exception as exc:  # noqa: BLE001
        dest.unlink(missing_ok=True)
        raise HTTPException(400, f"无法解析该媒体文件：{exc}") from exc

    record = {
        "id": fid,
        "path": str(dest),
        "name": name,
        "kind": kind,
        "size": written,
        "info": info,
        "url": f"/files/upload/{fid}",
    }
    _register_upload(record)
    return {"ok": True, "file": record}


@app.post("/api/sample/{kind}")
def load_sample(kind: str) -> dict[str, Any]:
    name = SAMPLE_FILES.get(kind)
    if not name:
        raise HTTPException(404, "没有该类示例文件")
    path = SAMPLE_DIR / name
    if not path.exists():
        raise HTTPException(404, "示例文件缺失")
    fid = uuid.uuid4().hex
    info = probe_media(str(path), kind)
    record = {
        "id": fid,
        "path": str(path),
        "name": name,
        "kind": kind,
        "size": file_size(path),
        "info": info,
        "url": f"/files/sample/{name}",
    }
    _register_upload(record)
    return {"ok": True, "file": record}


@app.post("/api/compress")
def compress(payload: dict[str, Any]) -> dict[str, Any]:
    fid = str(payload.get("file_id") or "")
    record = UPLOADS.get(fid)
    if record is None:
        raise HTTPException(404, "文件不存在或服务已重启，请重新上传")

    kind = record["kind"]
    fmt = str(payload.get("format") or "").lower()

    if kind == "image":
        if fmt not in IMAGE_FORMATS:
            raise HTTPException(400, f"图片不支持该输出格式：{fmt}")
        try:
            result = compress_image(
                record["path"],
                fmt,
                quality=_int_or(payload.get("quality"), 85),
                lossless=_to_bool(payload.get("lossless", False)),
                method=_int_or(payload.get("method"), 4),
                compress_level=_int_or(payload.get("compress_level"), 6),
                palette_colors=_int_or(payload.get("palette_colors"), 0),
                subsampling=_int_or(payload.get("subsampling"), 2),
                source_name=record["name"],
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(500, f"压缩失败：{exc}") from exc
    elif kind == "audio":
        if fmt not in AUDIO_FORMATS:
            raise HTTPException(400, f"音频不支持该输出格式：{fmt}")
        try:
            result = compress_audio(
                record["path"],
                fmt,
                bitrate=_int_or(payload.get("bitrate"), 128),
                quality=_int_or(payload.get("quality"), 5),
                compression_level=_int_or(payload.get("compression_level"), 5),
                source_name=record["name"],
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(500, f"压缩失败：{exc}") from exc
    elif kind == "video":
        raise HTTPException(400, "视频压缩请使用任务接口 /api/jobs/video")
    else:
        raise HTTPException(400, f"{kind} 压缩尚未接入")

    output_path = Path(result.pop("output_path"))
    result["output_url"] = f"/files/output/{output_path.name}"
    result["output_name"] = output_path.name
    return {
        "ok": True,
        "original_url": record["url"],
        "result": result,
    }


@app.post("/api/benchmark")
def benchmark(payload: dict[str, Any]) -> dict[str, Any]:
    fid = str(payload.get("file_id") or "")
    record = UPLOADS.get(fid)
    if record is None:
        raise HTTPException(404, "文件不存在或服务已重启，请重新上传")
    if record["kind"] not in ("image", "audio", "video"):
        raise HTTPException(400, "不支持该类型")
    try:
        data = run_benchmark(record["path"], record["kind"])
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"批量实验失败：{exc}") from exc
    return {"ok": True, "source": record["name"], **data}


@app.post("/api/jobs/video")
def start_video_job(payload: dict[str, Any]) -> dict[str, Any]:
    fid = str(payload.get("file_id") or "")
    record = UPLOADS.get(fid)
    if record is None:
        raise HTTPException(404, "文件不存在或服务已重启，请重新上传")
    if record["kind"] != "video":
        raise HTTPException(400, "该文件不是视频")

    fmt = str(payload.get("format") or "").lower()
    if fmt not in VIDEO_FORMATS:
        raise HTTPException(400, f"视频不支持该编码：{fmt}")

    job_id = uuid.uuid4().hex
    with JOBS_LOCK:
        if not _register_job(job_id, {
            "status": "queued",
            "progress": 0.0,
            "created": time.time(),
        }):
            raise HTTPException(429, "视频任务过多，请稍后再试")

    def worker() -> None:
        def on_progress(ratio: float) -> None:
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                if job is not None:
                    job["status"] = "running"
                    job["progress"] = round(max(job.get("progress", 0.0), min(0.98, ratio * 0.96)), 4)

        try:
            result = compress_video(
                record["path"],
                fmt,
                crf=_int_or(payload.get("crf"), 23),
                preset=str(payload.get("preset") or "medium").lower(),
                scale=str(payload.get("scale") or "original").lower(),
                progress_cb=on_progress,
                source_name=record["name"],
            )
            output_path = Path(result.pop("output_path"))
            result["output_url"] = f"/files/output/{output_path.name}"
            result["output_name"] = output_path.name
            with JOBS_LOCK:
                JOBS[job_id] = {
                    **JOBS.get(job_id, {}),
                    "status": "done",
                    "progress": 1.0,
                    "result": result,
                }
        except Exception as exc:  # noqa: BLE001
            with JOBS_LOCK:
                JOBS[job_id] = {
                    **JOBS.get(job_id, {}),
                    "status": "error",
                    "error": str(exc),
                }

    VIDEO_EXECUTOR.submit(worker)
    return {"ok": True, "job_id": job_id}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str) -> dict[str, Any]:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None:
            raise HTTPException(404, "任务不存在")
        return {"ok": True, **job}


def _human_size(bytes_value: Any) -> str:
    try:
        value = float(bytes_value)
    except (TypeError, ValueError):
        return "未知"
    if value < 1024:
        return f"{value:.0f} B"
    for unit in ("KB", "MB", "GB"):
        value /= 1024
        if value < 1024 or unit == "GB":
            return f"{value:.1f} {unit}"
    return "未知"


def _context_text(context: dict[str, Any]) -> str:
    lines: list[str] = []
    file = context.get("file")
    if file:
        bits = [f"文件名 {file.get('name')}", f"类型 {file.get('kind')}", f"大小 {_human_size(file.get('size'))}"]
        info = file.get("info") or {}
        if info.get("width"):
            bits.append(f"{info.get('width')}×{info.get('height')}")
        if info.get("duration"):
            bits.append(f"时长 {info.get('duration')} 秒")
        lines.append("当前文件：" + "，".join(bits))
    else:
        lines.append("当前文件：无")

    result = context.get("result")
    if result:
        change = -float(result.get("ratio", 0) or 0) * 100
        shown = "0.0%" if abs(change) < 0.05 else f"{change:+.1f}%"
        metric_bits = []
        if result.get("psnr") is not None:
            metric_bits.append(f"PSNR {result.get('psnr')} dB")
        if result.get("ssim") is not None:
            metric_bits.append(f"SSIM {result.get('ssim')}")
        if result.get("snr") is not None:
            metric_bits.append(f"SNR {result.get('snr')} dB")
        elif result.get("lossless"):
            metric_bits.append("无损校验通过")
        metrics_str = "，".join(metric_bits) if metric_bits else "无失真指标"
        lines.append(
            "上次压缩结果："
            f"输出 {_human_size(result.get('output_size'))}，"
            f"体积变化 {shown}（负值表示变小，正值表示变大），"
            f"{metrics_str}，"
            f"耗时 {result.get('elapsed_ms')} ms"
        )
    fmt_name = context.get("format")
    if fmt_name:
        cur_params = context.get("params")
        if isinstance(cur_params, dict) and cur_params:
            p_bits = []
            for k, v in cur_params.items():
                if k == "subsampling":
                    sub_map = {"0": "4:4:4", "1": "4:2:2", "2": "4:2:0"}
                    p_bits.append(f"色度抽样={sub_map.get(str(v), v)}")
                else:
                    p_bits.append(f"{k}={v}")
            lines.append(f"当前输出格式与参数：{fmt_name}（{'，'.join(p_bits)}）")
        else:
            lines.append(f"当前选择的输出格式：{fmt_name}")
    bench = context.get("benchmark")
    if isinstance(bench, dict) and isinstance(bench.get("items"), list) and bench["items"]:
        summary_items = []
        for item in bench["items"]:
            chg = -float(item.get("ratio", 0) or 0) * 100
            chg_s = "0.0%" if abs(chg) < 0.05 else f"{chg:+.1f}%"
            q = item.get("snr") if item.get("snr") is not None else item.get("psnr")
            q_label = "SNR" if item.get("snr") is not None else "PSNR"
            q_s = f"/{q_label} {q}dB" if q is not None else ""
            summary_items.append(f"{item.get('label')}({chg_s}{q_s})")
        lines.append("当前文件参数扫描结果：" + "，".join(summary_items))
    return "\n".join(lines)


def _knowledge_text(chunks: list[dict]) -> str:
    return "\n".join(f"- {chunk['title']}：{chunk['text']}" for chunk in chunks)


def _contradicts(reply: str) -> bool:
    """1.5B 模型偶尔会把 PNG/JPEG 的无损/有损说反，做一层事实兜底。
    只匹配“有损压缩/有损格式”等明确表述，避免误伤“有损误差”这类正确用法。"""
    for sentence in re.split(r"[。！？\n]", reply):
        s = sentence.lower()
        if any(neg in s for neg in ("不是无损", "并非无损", "不属于无损", "不是有损", "并非有损", "不属于有损")):
            continue
        if "png" in s and re.search(r"(?<!无)有损(压缩|格式|编码)", s) and "无损" not in s:
            return True
        if ("jpeg" in s or "jpg" in s) and re.search(r"(?<!无)无损(压缩|格式|编码)", s):
            return True
        if "flac" in s and re.search(r"(?<!无)有损(压缩|格式|编码)", s) and "无损" not in s:
            return True
        if "mp3" in s and re.search(r"(?<!无)无损(压缩|格式|编码)", s):
            return True
    return False


def _knowledge_answer(chunks: list[dict]) -> str:
    body = "\n".join(f"- {chunk['title']}：{chunk['text']}" for chunk in chunks)
    return f"根据课程知识库：\n{body}"


def _result_answer(context: dict[str, Any]) -> str:
    """用固定模板复述上次结果，避免小模型把“体积变化”说成负的压缩率。"""
    result = context.get("result") or {}
    change = -float(result.get("ratio") or 0) * 100
    change_text = "0.0%" if abs(change) < 0.05 else f"{change:+.1f}%"
    file = context.get("file") or {}
    bits: list[str] = []
    if file.get("size") and result.get("output_size"):
        bits.append(f"{_human_size(file.get('size'))} → {_human_size(result.get('output_size'))}")
    bits.append(f"体积变化 {change_text}")
    for key, label, unit in (("psnr", "PSNR", " dB"), ("ssim", "SSIM", ""), ("snr", "SNR", " dB")):
        value = result.get(key)
        if value is not None:
            bits.append(f"{label} {value}{unit}")
    if change < -0.05:
        trend = "文件变小"
    elif change > 0.05:
        trend = "文件变大"
    else:
        trend = "体积基本不变"
    return f"上次压缩结果：{'，'.join(bits)}，{trend}。"


def _benchmark_advice(context: dict[str, Any]) -> dict[str, Any] | None:
    """结合实验台刚跑完的参数扫描数据，给出准确、易懂的选档建议与一键应用动作。"""
    bench = context.get("benchmark")
    if not isinstance(bench, dict):
        return None
    items = bench.get("items") or []
    if not isinstance(items, list) or not items:
        return None

    b_kind = str(bench.get("kind") or context.get("kind") or "image")
    source = bench.get("source") or (context.get("file") or {}).get("name") or "当前文件"
    q_key = "snr" if items[0].get("snr") is not None else "psnr"
    q_name = "SNR" if q_key == "snr" else "PSNR"

    def fmt_chg(ratio: Any) -> str:
        val = -float(ratio or 0) * 100
        return "0.0%" if abs(val) < 0.05 else f"{val:+.1f}%"

    smallest = min(items, key=lambda x: x.get("output_size") or float("inf"))
    larger = [str(x.get("label")) for x in items if float(x.get("ratio") or 0) < -0.0005]

    best_item = None
    best_score = float("-inf")
    for item in items:
        ratio = float(item.get("ratio") or 0)
        if ratio <= 0:
            continue
        q = float(item.get(q_key) or 0)
        ssim_bonus = float(item.get("ssim") or 0) * 20.0
        score = q + ssim_bonus + min(ratio, 0.7) * 12.0
        if score > best_score:
            best_score = score
            best_item = item
    if best_item is None:
        best_item = smallest

    fixed_note = {
        "image": "JPEG · 色度抽样 4:2:0",
        "audio": "MP3 编码",
        "video": "H.264 · 快速预设 · 原始分辨率",
    }.get(b_kind, "")
    head_line = f"根据「{source}」刚扫完的 {len(items)} 组实测数据（扫描固定项：{fixed_note}），给你三个参考结论：" if fixed_note else f"根据「{source}」刚扫完的 {len(items)} 组实测数据，给你三个参考结论："
    lines = [head_line]
    q_best = best_item.get(q_key)
    q_best_txt = f"，{q_name} {float(q_best):.1f} dB" if q_best is not None else ""
    ssim_txt = f"、SSIM {float(best_item['ssim']):.4f}" if best_item.get("ssim") is not None else ""
    lines.append(
        f"1. 最均衡推荐：{best_item.get('label')}（输出 {_human_size(best_item.get('output_size'))}，"
        f"体积变化 {fmt_chg(best_item.get('ratio'))}{q_best_txt}{ssim_txt}），画质/音质与体积比较平衡。"
    )
    lines.append(
        f"2. 最省空间：{smallest.get('label')}（输出 {_human_size(smallest.get('output_size'))}，"
        f"体积变化 {fmt_chg(smallest.get('ratio'))}），适合只求文件小、对细节要求不高的场景。"
    )
    if larger:
        lines.append(
            f"3. 避坑提醒：{'、'.join(larger)} 体积反而比原文件更大，因为源文件本身已经压缩过，"
            "用过高档位重编码反而会增加体积，不建议选。"
        )

    param = _to_int(best_item.get("param"))
    suggested_action: dict[str, Any] | None = None
    suggested_label = ""
    suggested_meta: dict[str, Any] = {"source": "benchmark", "fixedKeys": []}
    if param is not None:
        if b_kind == "image":
            suggested_action = {"action": "compress", "format": "jpeg", "quality": max(1, min(100, param)), "subsampling": 2}
            suggested_label = f"填入推荐参数：JPEG {best_item.get('label')}（4:2:0）"
            suggested_meta = {"source": "benchmark", "fixedKeys": ["subsampling"]}
        elif b_kind == "audio":
            suggested_action = {"action": "compress", "format": "mp3", "bitrate": max(32, min(320, param))}
            suggested_label = f"填入推荐参数：MP3 {best_item.get('label')}"
        elif b_kind == "video":
            suggested_action = {"action": "compress", "format": "h264", "crf": max(0, min(51, param)), "preset": "veryfast", "scale": "original"}
            suggested_label = f"填入推荐参数：H.264 {best_item.get('label')}"
            suggested_meta = {"source": "benchmark", "fixedKeys": ["preset", "scale"]}

    return {
        "ok": True,
        "reply": "\n".join(lines),
        "action": None,
        "suggested_action": suggested_action,
        "suggested_label": suggested_label,
        "suggested_meta": suggested_meta,
    }


def _looks_like_command(text: str) -> bool:
    if re.search(r"(不要|别|不用|无需|取消).{0,8}(压缩|压|转|编码)", text):
        return False
    # 扫描、对比或请求推荐档位时只给建议，不自动擅自压缩
    if re.search(r"(扫描|扫一遍|扫一下|所有档位|各档位|推荐|建议|哪一档|哪个好|对比)", text):
        return False
    has_verb = bool(re.search(r"(压缩|压一下|压成|转成|导出|编码|压到)", text))
    # “把这张图压成 JPEG 可以吗”这类带礼貌尾缀的请求也要执行
    if has_verb and re.match(r"^\s*(请|帮我|给我|把|将|麻烦)", text):
        return True
    if re.search(r"(为什么|什么是|解释|原理|区别|怎么|如何|介绍|讲讲|是什么|吗|呢)", text):
        return False
    return has_verb


def _to_int(value: Any) -> int | None:
    try:
        return int(float(str(value).strip().rstrip("%")))
    except (TypeError, ValueError):
        return None


def _int_or(value: Any, default: int) -> int:
    parsed = _to_int(value)
    return default if parsed is None else parsed


def _to_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("true", "1", "yes", "是", "on")
    return bool(value)


def _sanitize_action(action: dict[str, Any] | None, kind: str | None) -> dict[str, Any] | None:
    if not action or kind not in ("image", "audio", "video"):
        return None
    allowed = {
        "image": {"jpeg", "png", "webp"},
        "audio": {"mp3", "flac", "ogg", "wav"},
        "video": {"h264", "h265"},
    }[kind]
    fmt = str(action.get("format") or "").lower()
    if fmt not in allowed:
        return None
    clean: dict[str, Any] = {"action": "compress", "format": fmt}
    if kind == "image":
        if (value := _to_int(action.get("quality"))) is not None:
            clean["quality"] = max(1, min(100, value))
        if (value := _to_int(action.get("subsampling"))) is not None and value in (0, 1, 2):
            clean["subsampling"] = value
        if (value := _to_int(action.get("compress_level"))) is not None:
            clean["compress_level"] = max(0, min(9, value))
        if (value := _to_int(action.get("palette_colors"))) is not None and value in (0, 64, 128, 256):
            clean["palette_colors"] = value
        if "lossless" in action:
            raw = action["lossless"]
            if isinstance(raw, str):
                clean["lossless"] = raw.strip().lower() in ("true", "1", "yes", "是")
            else:
                clean["lossless"] = bool(raw)
        if (value := _to_int(action.get("method"))) is not None:
            clean["method"] = max(0, min(6, value))
    elif kind == "audio":
        if (value := _to_int(action.get("bitrate"))) is not None:
            clean["bitrate"] = max(32, min(320, value))
        if (value := _to_int(action.get("compression_level"))) is not None:
            clean["compression_level"] = max(0, min(8, value))
        if (value := _to_int(action.get("quality"))) is not None:
            clean["quality"] = max(0, min(10, value))
    else:
        if (value := _to_int(action.get("crf"))) is not None:
            clean["crf"] = max(0, min(51, value))
        preset = str(action.get("preset") or "").lower()
        if preset in ("veryfast", "medium", "slow"):
            clean["preset"] = preset
        scale = str(action.get("scale") or "").lower()
        if scale in ("original", "1920", "1280", "854"):
            clean["scale"] = scale
    return clean


@app.get("/api/llm/status")
def llm_status() -> dict[str, Any]:
    return {"ok": True, **llm_engine.status()}


@app.post("/api/llm/load")
def llm_load() -> dict[str, Any]:
    st = llm_engine.status()
    if st.get("loaded") or not st.get("available"):
        return {"ok": True, **st}

    def safe_load() -> None:
        try:
            llm_engine.load()
        except Exception:
            pass

    threading.Thread(target=safe_load, daemon=True).start()
    return {"ok": True, **llm_engine.status()}


@app.post("/api/chat")
def chat(payload: dict[str, Any]) -> dict[str, Any]:
    messages = payload.get("messages") or []
    if not isinstance(messages, list) or not messages:
        raise HTTPException(400, "缺少对话内容")
    messages = [
        item for item in messages
        if isinstance(item, dict)
        and item.get("role") in ("user", "assistant")
        and isinstance(item.get("content"), str)
    ]
    if not messages:
        raise HTTPException(400, "缺少有效的对话内容")
    context = payload.get("context") or {}
    if not isinstance(context, dict):
        context = {}
    last_user = ""
    for item in reversed(messages):
        if item.get("role") == "user":
            last_user = str(item.get("content") or "")
            break

    kind = context.get("kind")
    knowledge = retrieve(last_user, top_k=3)
    scored = retrieve_scored(last_user)
    total_score = sum(score for score, _ in scored[:3])

    # 1) 明确的压缩指令先用规则解析，保证“一句话压缩”稳定执行
    pre_action = rule_action(last_user, kind) if _looks_like_command(last_user) else None
    if pre_action:
        action = _sanitize_action(pre_action, kind)
        if action is None:
            label = {"image": "图片", "audio": "音频", "video": "视频"}.get(kind or "", "未知类型")
            return {
                "ok": True,
                "reply": f"当前载入的是{label}文件，不能输出 {pre_action.get('format')}。请先在实验台切换到对应类型并载入文件。",
                "action": None,
            }
        if not context.get("file"):
            return {
                "ok": True,
                "reply": "请先载入一个文件，或点“示例”/“用示例试试”，我再执行压缩。",
                "action": None,
            }
        return {"ok": True, "reply": "好的，正在按你的要求压缩。", "action": action}

    # 1.5) 结合实验台参数扫描结果给出选档建议与一键应用按钮
    if context.get("benchmark") and re.search(
        r"(扫描|曲线|解读|推荐|选哪|哪一档|建议|参考|档位|参数)", last_user
    ):
        advice = _benchmark_advice(context)
        if advice:
            return advice

    asks_concept = bool(re.search(r"(什么是|是什么意思|是什么|含义|定义|原理|区别|解释|干嘛的|怎么看)", last_user))
    asks_current = bool(re.search(r"(当前|这张|这个|这段|该|怎么选|推荐|适合)", last_user))

    # 2) 询问上次压缩结果时用固定模板回答（排除纯概念提问如“什么是 SNR”）
    if context.get("result") and not asks_concept and re.search(
        r"(结果|效果|怎么样|体积|压缩率|PSNR|SSIM|SNR|多大|多少)", last_user, re.IGNORECASE
    ):
        reply = _result_answer(context)
        if "压缩率" in last_user:
            reply += "这里统一用“体积变化”表示：负值表示文件变小，正值表示文件变大。"
        return {"ok": True, "reply": reply, "action": None}

    # 3) 高置信度纯概念问题直接引用课程知识库，避免小模型把无损/有损说反；
    #    若问题涉及“当前/这张/这个文件/怎么选/推荐”，则交给模型结合上下文回答。
    if not asks_current and scored:
        if total_score >= 3:
            if asks_concept and not re.search(r"(区别|对比|vs)", last_user, re.IGNORECASE) and scored[0][0] >= 2:
                return {"ok": True, "reply": _knowledge_answer([scored[0][1]]), "action": None}
            return {"ok": True, "reply": _knowledge_answer(knowledge), "action": None}
        if asks_concept and scored[0][0] >= 2:
            chosen = knowledge[:2] if re.search(r"(区别|对比|vs)", last_user, re.IGNORECASE) else [scored[0][1]]
            return {"ok": True, "reply": _knowledge_answer(chosen), "action": None}

    # 4) 其余问题交给本地模型；若未下载大模型权重则优雅降级，避免直接报错
    def _fallback_reply() -> dict[str, Any]:
        if knowledge:
            body = _knowledge_answer(knowledge[:2])
            note = "（当前未检测到本地 Qwen 大模型权重，已按课程知识库模式回复；运行 python tools/prepare_models.py 下载权重后可启用完整自由对话。）"
            return {"ok": True, "reply": f"{body}\n\n{note}", "action": None, "fallback": True}
        return {
            "ok": True,
            "reply": (
                "当前未检测到本地 Qwen 大模型权重，已自动切换为轻量知识库模式。\n"
                "你仍可正常使用「扫描选档」、文字压缩指令（如“压成质量 80 的 JPEG”）和课程概念问答。\n"
                "如需启用完整自由对话，请在项目根目录运行：python tools/prepare_models.py"
            ),
            "action": None,
            "fallback": True,
        }

    if not llm_engine.status().get("available"):
        return _fallback_reply()

    context_text = _context_text(context)
    try:
        reply = llm_engine.chat(messages, context_text, _knowledge_text(knowledge))
    except (FileNotFoundError, ImportError):
        return _fallback_reply()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(503, f"本地模型不可用：{exc}") from exc

    if knowledge and _contradicts(reply):
        reply = _knowledge_answer(knowledge)

    raw_action = (
        extract_action(reply) or rule_action(last_user, kind)
    ) if _looks_like_command(last_user) else None
    if raw_action:
        reply = strip_action(reply)
        action = _sanitize_action(raw_action, kind)
        if action is None:
            label = {"image": "图片", "audio": "音频", "video": "视频"}.get(kind or "", "未知类型")
            return {
                "ok": True,
                "reply": f"当前载入的是{label}文件，不能输出 {raw_action.get('format')}。请先在实验台切换到对应类型并载入文件。",
                "action": None,
            }
        if not context.get("file"):
            return {
                "ok": True,
                "reply": "请先载入一个文件，或点“示例”/“用示例试试”，我再执行压缩。",
                "action": None,
            }
        return {"ok": True, "reply": reply.strip(), "action": action}

    if extract_action(reply):
        reply = strip_action(reply)
    if not reply.strip():
        reply = _knowledge_answer(knowledge) if knowledge else "我没听明白，换个说法试试。"
    return {"ok": True, "reply": reply.strip(), "action": None}


@app.get("/api/asr/status")
def asr_status() -> dict[str, Any]:
    return {"ok": True, **asr_engine.status()}


@app.post("/api/asr")
async def asr(audio: UploadFile = File(...)) -> dict[str, Any]:
    if not asr_engine.status().get("available"):
        raise HTTPException(
            400,
            "未检测到离线语音模型（models/asr/），请参考使用说明放入模型后重试；文字输入与扫描功能不受影响。",
        )
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    ext = Path(audio.filename or "audio.webm").suffix or ".webm"
    temp_path = TMP_DIR / f"asr_{uuid.uuid4().hex}{ext}"
    written = 0
    try:
        try:
            with temp_path.open("wb") as out:
                while True:
                    chunk = await audio.read(512 * 1024)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > 20 * 1024 * 1024:
                        raise HTTPException(413, "录音超过 20MB")
                    out.write(chunk)
        finally:
            await audio.close()

        samples = decode_mono(str(temp_path), 16000)
        result = asr_engine.transcribe(samples)
        return {"ok": True, **result}
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"语音识别失败：{exc}") from exc
    finally:
        temp_path.unlink(missing_ok=True)


@app.get("/files/sample/{filename}")
def serve_sample(filename: str) -> FileResponse:
    name = Path(filename).name
    path = SAMPLE_DIR / name
    if not path.exists():
        raise HTTPException(404, "示例文件不存在")
    return FileResponse(path)


@app.get("/files/upload/{fid}")
def serve_upload(fid: str) -> FileResponse:
    record = UPLOADS.get(fid)
    if record is None:
        raise HTTPException(404, "文件不存在")
    return FileResponse(record["path"])


@app.get("/files/output/{filename}")
def serve_output(filename: str) -> FileResponse:
    name = Path(filename).name
    path = OUTPUT_DIR / name
    if not path.exists():
        raise HTTPException(404, "输出文件不存在")
    return FileResponse(path)


@app.exception_handler(HTTPException)
async def http_error(_request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"ok": False, "error": exc.detail}, status_code=exc.status_code)


if __name__ == "__main__":
    import socket
    import urllib.request
    import webbrowser
    import uvicorn

    connect_host = "127.0.0.1" if HOST in ("0.0.0.0", "::", "") else HOST
    url = f"http://{connect_host}:{PORT}"
    health_url = f"{url}/api/health"
    local_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    # 若端口已被占用，先区分是已有 CompactLab 还是其他程序，给出清晰提示
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.4)
        in_use = probe.connect_ex((connect_host, PORT)) == 0
    if in_use:
        try:
            with local_opener.open(health_url, timeout=1.0) as resp:
                if resp.status == 200:
                    print(f"[提示] CompactLab 已在运行：{url}")
                    if os.environ.get("COMPACTLAB_OPEN_BROWSER") == "1":
                        webbrowser.open(url)
                    sys.exit(0)
        except Exception:
            pass
        print(f"[错误] 端口 {PORT} 已被其他程序占用，可设置环境变量 COMPACTLAB_PORT 后重试。")
        sys.exit(1)

    if os.environ.get("COMPACTLAB_OPEN_BROWSER") == "1":
        def _open_when_ready() -> None:
            for _ in range(100):
                time.sleep(0.25)
                try:
                    with local_opener.open(health_url, timeout=0.8) as resp:
                        if resp.status == 200:
                            webbrowser.open(url)
                            return
                except Exception:
                    continue
        threading.Thread(target=_open_when_ready, daemon=True).start()

    print(f"CompactLab: {url}")
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
