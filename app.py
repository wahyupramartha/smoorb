"""SMOORB — hapus background dari komputermu. Web app lokal: FastAPI + rembg (ONNX).

Jalankan:
    python -m uvicorn app:app --host 127.0.0.1 --port 8000
Lalu buka http://localhost:8000
"""

import asyncio
import gc
import io
import logging
import os
import json
import math
import threading
import time
import uuid
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps

import device_detect

log = logging.getLogger("bgremove")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MAX_UPLOAD_MB = int(os.getenv("BG_MAX_UPLOAD_MB", "25"))
Image.MAX_IMAGE_PIXELS = 50_000_000  # batas aman dari dekompresi berlebihan

STATE = {
    "device": None,          # hasil device_detect.detect()
    "session": None,         # rembg session aktif (warm)
    "current_model": None,   # nama model rembg yang sedang dimuat
    "provider_requested": None,
    "provider_active": None,
    "fallback_reason": None,
}
SESSION_LOCK = threading.Lock()

# Kunci pilihan UI -> nama model rembg. Satu session aktif dalam satu waktu
# agar RAM laptop kecil aman; file model tetap ter-cache di disk.
MODELS = {
    "cepat": ("Cepat (u2netp)", "u2netp"),
    "seimbang": ("Seimbang (ISNet)", "isnet-general-use"),
    "hd": ("HD sangat lambat (BiRefNet Lite)", "birefnet-general-lite"),
    "portrait": ("Portrait (BiRefNet Portrait)", "birefnet-portrait"),
    "general": ("Umum (BiRefNet General)", "birefnet-general"),
}
ALPHA_MAX_SIDE = 1536  # batas kerja alpha matting agar tidak sangat lambat


def _default_model_key(info):
    for key, (_label, model) in MODELS.items():
        if model == info.get("model"):
            return key
    return "seimbang"


def _resolve_session(model):
    """Buat session rembg, verifikasi provider aktif, fallback berantai ke CPU."""
    from rembg import new_session

    info = STATE["device"]
    # new_session() membuat SessionOptions sendiri; jumlah thread diatur
    # lewat env OMP_NUM_THREADS (didukung rembg versi stabil & main).
    cpu = info.get("cpu", {})
    cores = cpu.get("physical_cores") or cpu.get("logical_cores")
    if cores and "OMP_NUM_THREADS" not in os.environ:
        os.environ["OMP_NUM_THREADS"] = str(int(cores))
    for provider in info["provider_candidates"]:
        try:
            providers = [provider]
            if provider != "CPUExecutionProvider":
                providers.append("CPUExecutionProvider")
            session = new_session(model, providers=providers)
        except Exception as exc:  # provider/driver tidak cocok -> kandidat berikut
            STATE["fallback_reason"] = f"{provider}: {exc}"
            log.warning("Provider %s gagal membuat session: %s", provider, exc)
            continue
        active = session.inner_session.get_providers()
        if provider in active:
            STATE["session"] = session
            STATE["current_model"] = model
            STATE["provider_requested"] = provider
            STATE["provider_active"] = active[0]
            log.info("Backend aktif: %s (model %s)", active[0], model)
            return
        STATE["fallback_reason"] = (
            f"{provider} diminta tetapi yang aktif {active} "
            "(library CUDA/driver tidak cocok)"
        )
        log.warning(STATE["fallback_reason"])
    # Upaya terakhir: biarkan rembg memilih sendiri
    STATE["session"] = new_session(model)
    STATE["current_model"] = model
    STATE["provider_requested"] = "auto-rembg"
    STATE["provider_active"] = STATE["session"].inner_session.get_providers()[0]


def _get_session(model_key):
    """Session untuk model_key; ganti session lama bila model berubah."""
    if model_key not in MODELS:
        raise ValueError(f"Model tidak dikenal: {model_key}")
    model = MODELS[model_key][1]
    with SESSION_LOCK:
        if STATE["session"] is not None and STATE["current_model"] == model:
            return STATE["session"]
        # Lepas session lama agar RAM tidak menumpuk antar-model.
        STATE["session"] = None
        STATE["current_model"] = None
        gc.collect()
        _resolve_session(model)
        return STATE["session"]


# ---------- sampler metrik CPU/RAM/GPU (untuk grafik realtime) ----------

METRIC_BUFFER = deque(maxlen=240)  # 240 sampel x 0,5 dtk = 2 menit
METRIC_STOP = threading.Event()


def _metrics_loop(gpu_name):
    import psutil

    gpu_handle = None
    try:
        import pynvml

        pynvml.nvmlInit()
        gpu_handle = pynvml.nvmlDeviceGetHandleByIndex(0)
    except Exception:
        gpu_handle = None  # tanpa NVIDIA/pynvml: GPU dilaporkan tidak tersedia

    proc = psutil.Process()
    psutil.cpu_percent(interval=None, percpu=True)  # prime bacaan pertama
    while not METRIC_STOP.is_set():
        per_core = psutil.cpu_percent(interval=0.5, percpu=True)
        mem = psutil.virtual_memory()
        freq = psutil.cpu_freq()
        sample = {
            "t": time.time(),
            "cpu": round(sum(per_core) / len(per_core), 1) if per_core else 0.0,
            "ram_pct": round(mem.percent, 1),
            "ram_used_gb": round(mem.used / 1e9, 2),
            "ram_total_gb": round(mem.total / 1e9, 1),
            "proc_mem_gb": round(proc.memory_info().rss / 1e9, 2),
            "freq_mhz": int(freq.current) if freq else None,
            "gpu_pct": None,
            "gpu_mem_mb": None,
            "gpu_name": gpu_name,
        }
        if gpu_handle is not None:
            try:
                util = pynvml.nvmlDeviceGetUtilizationRates(gpu_handle)
                mem_info = pynvml.nvmlDeviceGetMemoryInfo(gpu_handle)
                sample["gpu_pct"] = util.gpu
                sample["gpu_mem_mb"] = round(mem_info.used / 1e6)
            except Exception:
                pass
        METRIC_BUFFER.append(sample)


@asynccontextmanager
async def lifespan(app: FastAPI):
    STATE["device"] = device_detect.detect()
    log.info("Hardware: %s", STATE["device"]["cpu"])
    log.info("GPU terdeteksi: %s", STATE["device"]["nvidia"] or STATE["device"]["gpus"])
    log.info("Provider kandidat: %s", STATE["device"]["provider_candidates"])
    # Download model pertama kali bisa lama.
    await asyncio.to_thread(_get_session, _default_model_key(STATE["device"]))
    gpu_name = None
    if STATE["device"].get("nvidia"):
        gpu_name = STATE["device"]["nvidia"].get("name")
    elif STATE["device"].get("gpus"):
        gpu_name = STATE["device"]["gpus"][0].get("name")
    threading.Thread(target=_metrics_loop, args=(gpu_name,), daemon=True).start()
    yield
    METRIC_STOP.set()


app = FastAPI(title="SMOORB", lifespan=lifespan)


@app.middleware("http")
async def no_cache_pages(request, call_next):
    # Halaman & aset statis wajib revalidasi tiap muat (etag tetap membuat
    # respons 304 murah bila tak berubah) — tanpa ini browser memakai cache
    # heuristik lama dan UI bisa tertinggal satu versi dari server.
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/device")
def api_device():
    info = STATE["device"] or device_detect.detect()
    provider = STATE["provider_active"] or info["provider_candidates"][0]
    return {
        **info,
        "provider_label": device_detect.PROVIDER_LABEL.get(provider, provider),
        "provider_active": STATE["provider_active"],
        "provider_requested": STATE["provider_requested"],
        "fallback_reason": STATE["fallback_reason"],
        "session_ready": STATE["session"] is not None,
        "current_model": STATE["current_model"],
        "default_model_key": _default_model_key(info),
        "models": [
            {"key": key, "label": label, "model": model}
            for key, (label, model) in MODELS.items()
        ],
    }


@app.get("/api/metrics")
def api_metrics():
    return {"samples": list(METRIC_BUFFER)}


@app.get("/api/metrics/stream")
async def api_metrics_stream():
    async def gen():
        last_t = METRIC_BUFFER[-1]["t"] if METRIC_BUFFER else 0.0
        yield f"data: {json.dumps({'samples': list(METRIC_BUFFER)})}\n\n"
        while True:
            await asyncio.sleep(0.5)
            new = [s for s in METRIC_BUFFER if s["t"] > last_t]
            if new:
                last_t = new[-1]["t"]
                yield f"data: {json.dumps({'samples': new})}\n\n"

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _alpha_solver_with_progress(arr, trimap_norm, progress):
    """estimate_alpha_cf dengan progres solver CG asli (residu per iterasi)."""
    from pymatting.alpha.estimate_alpha_cf import estimate_alpha_cf

    counter = [0]
    last_sent = [-1.0]

    def _cg_cb(*args):
        counter[0] += 1
        norm_b, norm_r = args[3], args[5]
        solver_pct = 1.0
        if norm_b > 0:
            solver_pct = max(0.0, min(1.0, math.log10(norm_b / max(norm_r, 1e-30)) / 7.0))
        if solver_pct - last_sent[0] < 0.02:
            return
        last_sent[0] = solver_pct
        progress(
            "alpha",
            0.15 + 0.55 * solver_pct,
            f"Solver alpha… iterasi {counter[0]}",
        )

    cg_kwargs = {"callback": _cg_cb} if progress else {}
    return estimate_alpha_cf(arr, trimap_norm, cg_kwargs=cg_kwargs)


def _full_alpha_from_mask(img, mask, progress=None):
    """Alpha matting penuh (cara lama rembg) dari mask yang sudah ada."""
    import numpy as np
    from PIL import Image as PILImage
    from pymatting.foreground.estimate_foreground_ml import estimate_foreground_ml
    from scipy.ndimage import binary_erosion

    if progress:
        progress("alpha", 0.05, "Trimap")
    is_fg = binary_erosion(mask > 240, structure=np.ones((10, 10)))
    is_bg = binary_erosion(mask < 10, structure=np.ones((10, 10)), border_value=1)
    trimap = np.full(mask.shape, 128, dtype=np.float32)
    trimap[is_fg] = 255
    trimap[is_bg] = 0

    arr = np.asarray(img, dtype=np.float64) / 255.0
    if progress:
        progress("alpha", 0.15, "Solver alpha…")
    alpha = _alpha_solver_with_progress(arr, trimap / 255.0, progress)
    if progress:
        progress("alpha", 0.70, "Estimasi foreground…")
    foreground = estimate_foreground_ml(arr, alpha)
    if progress:
        progress("alpha", 0.95, "Menggabungkan hasil…")
    cutout = np.dstack([foreground, alpha])
    cutout = np.clip(cutout * 255, 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    PILImage.fromarray(cutout, mode="RGBA").save(buf, "PNG")
    return buf.getvalue()


def _band_alpha_cutout(img, session, progress=None):
    """Alpha matting terbatas pita tepi (trimap band).

    Mask awal dari model hanya dipakai untuk menentukan pita tak-pasti di
    garis tepi. pymatting (closed-form) hanya berjalan pada crop kotak
    pembatas pita itu, lalu hasilnya ditempel balik hanya pada piksel di
    dalam pita. Piksel di luar pita memakai gambar & mask asli persis,
    sehingga hasil identik di luar pita tetapi jauh lebih cepat.
    Mengembalikan bytes PNG RGBA. Melempar exception bila gagal ->
    pemanggil fallback ke alpha matting penuh rembg.
    """
    import numpy as np
    from PIL import Image as PILImage
    from pymatting.alpha.estimate_alpha_cf import estimate_alpha_cf
    from pymatting.foreground.estimate_foreground_ml import estimate_foreground_ml
    from rembg import remove
    from scipy.ndimage import distance_transform_edt

    mask_img = remove(img, session=session, only_mask=True)
    if progress:
        progress("alpha", 0.05, "Trimap pita tepi")  # inferensi selesai
    mask = np.asarray(mask_img.convert("L")).astype(np.float32)
    h, w = mask.shape
    fg = mask > 127
    if not fg.any() or fg.all():
        raise ValueError("Mask awal kosong atau penuh, tidak ada tepi.")

    band = int(min(12, max(4, round(0.005 * max(h, w)))))
    dist_in = distance_transform_edt(fg)    # jarak piksel fg ke background
    dist_out = distance_transform_edt(~fg)  # jarak piksel bg ke foreground
    unknown = (fg & (dist_in <= band)) | ((~fg) & (dist_out <= band))

    trimap = np.full(mask.shape, 128, dtype=np.float32)
    trimap[fg & (dist_in > band)] = 255
    trimap[(~fg) & (dist_out > band)] = 0

    ys, xs = np.where(unknown)
    pad = 4
    y0 = max(0, int(ys.min()) - pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    x0 = max(0, int(xs.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    log.info(
        "Alpha band: crop %dx%d dari %dx%d (pita %dpx)",
        x1 - x0, y1 - y0, w, h, band,
    )

    # Crop pita selalu dicoba dulu: bahkan crop 70% gambar tetap jauh lebih
    # ringan di memori daripada alpha penuh. Urutan degradasi bila solver
    # gagal: crop -> penuh (mask sama) -> mask mentah (tetap berhasil).
    try:
        crop = np.asarray(img.crop((x0, y0, x1, y1)), dtype=np.float64) / 255.0
        if progress:
            progress("alpha", 0.15, "Solver alpha…")
        alpha = _alpha_solver_with_progress(crop, trimap[y0:y1, x0:x1] / 255.0, progress)
        if progress:
            progress("alpha", 0.70, "Estimasi foreground…")
        foreground = estimate_foreground_ml(crop, alpha)
        if progress:
            progress("alpha", 0.95, "Menggabungkan hasil…")
    except Exception:
        log.warning("Alpha band crop gagal, fallback alpha penuh dari mask")
        try:
            return _full_alpha_from_mask(img, mask, progress)
        except Exception:
            log.warning("Alpha penuh gagal (RAM?), memakai mask mentah")
            cutout = img.convert("RGBA")
            cutout.putalpha(PILImage.fromarray(mask.astype(np.uint8), mode="L"))
            buf = io.BytesIO()
            cutout.save(buf, "PNG")
            return buf.getvalue()

    out_rgb = np.asarray(img).copy()
    out_alpha = mask.copy()
    unknown_crop = unknown[y0:y1, x0:x1]
    region_rgb = out_rgb[y0:y1, x0:x1]
    region_alpha = out_alpha[y0:y1, x0:x1]
    region_rgb[unknown_crop] = np.clip(
        foreground[unknown_crop] * 255.0, 0, 255).astype(np.uint8)
    region_alpha[unknown_crop] = np.clip(
        alpha[unknown_crop] * 255.0, 0, 255).astype(np.float32)
    out_rgb[y0:y1, x0:x1] = region_rgb
    out_alpha[y0:y1, x0:x1] = region_alpha

    cutout = PILImage.fromarray(out_rgb, mode="RGB").convert("RGBA")
    cutout.putalpha(PILImage.fromarray(out_alpha.astype(np.uint8), mode="L"))
    buf = io.BytesIO()
    cutout.save(buf, "PNG")
    return buf.getvalue()


def _validate_image(data):
    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"File melebihi {MAX_UPLOAD_MB} MB.")
    try:
        Image.open(io.BytesIO(data)).verify()
    except Exception:
        raise HTTPException(400, "File bukan gambar yang valid.")


async def _process_image(data, model, alpha_matting, progress=None):
    """Proses satu gambar; progress(stage) dipanggil antar-tahap yang nyata.

    Tahap: session (muat model) -> inference -> alpha -> encode.
    progress dipanggil dari thread worker untuk tahap alpha; pemanggil
    (job) hanya menyimpan tahap terakhir ke dict status.
    """
    def cb(stage, sub_pct=None, sub_label=None):
        if progress:
            progress(stage, sub_pct, sub_label)

    cb("session")
    session = await asyncio.to_thread(_get_session, model)  # ValueError bila model tak dikenal

    from functools import partial
    from rembg import remove

    if alpha_matting:
        # Alpha matting dibatasi sisi kerja + pita tepi saja (cepat);
        # hasil ikut resolusi ini (mode HD untuk tepi, bukan cetak besar).
        cb("inference")
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
        if max(img.size) > ALPHA_MAX_SIDE:
            img.thumbnail((ALPHA_MAX_SIDE, ALPHA_MAX_SIDE), Image.Resampling.LANCZOS)
        try:
            out = await asyncio.to_thread(_band_alpha_cutout, img, session, cb)
        except Exception:
            log.warning("Alpha band gagal, fallback ke alpha matting penuh rembg")
            cb("alpha")
            buf = io.BytesIO()
            img.save(buf, "PNG")
            out = await asyncio.to_thread(
                partial(remove, buf.getvalue(), session=session, alpha_matting=True)
            )
    else:
        cb("inference")
        out = await asyncio.to_thread(
            partial(remove, data, session=session, alpha_matting=False)
        )
    cb("encode")
    return out


JOBS = {}
# Rata-rata bergerak durasi tiap tahap (detik) per model+mode alpha.
# Dipakai frontend menginterpolasi bar di dalam satu tahap yang berjalan —
# ONNX sendiri tidak memberi callback persen di tengah inferensi.
STAGE_EMA = {}


def _ema_record(model, alpha_matting, stage, duration_s):
    if duration_s <= 0:
        return
    key = f"{model}|{int(bool(alpha_matting))}|{stage}"
    old = STAGE_EMA.get(key)
    STAGE_EMA[key] = duration_s if old is None else 0.65 * old + 0.35 * duration_s


async def _run_job(job_id, data, model, alpha_matting):
    track = {"stage": "queued", "t": time.monotonic()}

    def prog(stage, sub_pct=None, sub_label=None):
        now = time.monotonic()
        job = JOBS.get(job_id)
        if stage != track["stage"]:
            _ema_record(model, alpha_matting, track["stage"], now - track["t"])
            track["stage"] = stage
            track["t"] = now
            if job:
                job["stage_since"] = time.time()
        if job:
            job["stage"] = stage
            job["sub_pct"] = sub_pct
            job["sub_label"] = sub_label

    try:
        out = await _process_image(data, model, alpha_matting, prog)
        _ema_record(model, alpha_matting, track["stage"], time.monotonic() - track["t"])
        job = JOBS.get(job_id)
        if job:
            job.update(stage="done", result=out)
    except Exception as exc:
        log.exception("Job %s gagal", job_id)
        job = JOBS.get(job_id)
        if job:
            job.update(stage="error", error=str(exc))


@app.post("/api/remove")
async def api_remove(
    file: UploadFile = File(...),
    model: str = Form("seimbang"),
    alpha_matting: bool = Form(False),
):
    if STATE["session"] is None and STATE["current_model"] is None:
        # Startup belum selesai membuat session default.
        raise HTTPException(503, "Model belum siap, tunggu server selesai start.")
    data = await file.read()
    _validate_image(data)
    try:
        out = await _process_image(data, model, alpha_matting)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        log.exception("Inference gagal")
        raise HTTPException(500, f"Proses gagal: {exc}")
    return Response(content=out, media_type="image/png")


@app.post("/api/jobs")
async def api_create_job(
    file: UploadFile = File(...),
    model: str = Form("seimbang"),
    alpha_matting: bool = Form(False),
):
    """Buat job proses; frontend polling GET /api/jobs/{id} untuk tahapnya."""
    data = await file.read()
    _validate_image(data)
    job_id = str(uuid.uuid4())
    JOBS[job_id] = {
        "stage": "queued", "result": None, "error": None,
        "sub_pct": None, "sub_label": None,
        "model": model, "alpha_matting": bool(alpha_matting),
        "stage_since": time.time(),
    }
    asyncio.create_task(_run_job(job_id, data, model, alpha_matting))
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
def api_job_status(job_id: str):
    job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(404, "Job tidak ditemukan (server mungkin baru restart).")
    ema = STAGE_EMA.get(f"{job.get('model')}|{int(bool(job.get('alpha_matting')))}|{job['stage']}")
    return {
        "job_id": job_id,
        "stage": job["stage"],
        "error": job["error"],
        "done": job["stage"] == "done",
        "has_result": job["result"] is not None,
        "stage_elapsed_ms": int((time.time() - job.get("stage_since", time.time())) * 1000),
        "expected_ms": int(ema * 1000) if ema else None,
        "sub_pct": job.get("sub_pct"),
        "sub_label": job.get("sub_label"),
    }


@app.get("/api/jobs/{job_id}/result")
def api_job_result(job_id: str):
    job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(404, "Job tidak ditemukan (server mungkin baru restart).")
    if job["stage"] == "error":
        raise HTTPException(500, f"Proses gagal: {job['error']}")
    if job["stage"] != "done" or job["result"] is None:
        raise HTTPException(409, f"Belum selesai (tahap: {job['stage']}).")
    result = job["result"]
    del JOBS[job_id]  # hasil hanya diambil sekali
    return Response(content=result, media_type="image/png")


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
