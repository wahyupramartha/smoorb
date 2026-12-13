"""Deteksi hardware laptop dan pemilihan backend inference.

Berdiri sendiri: hanya memakai stdlib (+ psutil/onnxruntime jika tersedia),
sehingga bisa dijalankan SEBELUM install sebagai pre-install check:
    python device_detect.py
"""

import ctypes
import json
import os
import platform
import shutil
import subprocess
import sys

PROVIDER_ORDER = [
    "CUDAExecutionProvider",
    "ROCMExecutionProvider",
    "DmlExecutionProvider",  # AMD/Intel GPU di Windows
    "OpenVINOExecutionProvider",  # Intel iGPU/CPU
    "CPUExecutionProvider",  # fallback selalu ada
]

PROVIDER_LABEL = {
    "CUDAExecutionProvider": "GPU (CUDA)",
    "ROCMExecutionProvider": "GPU (ROCm)",
    "DmlExecutionProvider": "GPU (DirectML)",
    "OpenVINOExecutionProvider": "GPU/CPU (OpenVINO)",
    "CPUExecutionProvider": "CPU",
}


def _cpu_ram_fallback():
    """Total RAM via kernel32 bila psutil tidak tersedia (Windows)."""
    if sys.platform != "win32":
        return None
    try:
        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        stat = MEMORYSTATUSEX()
        stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
            return round(stat.ullTotalPhys / 1e9, 1)
    except Exception:
        pass
    return None


def get_cpu_info():
    info = {
        "name": platform.processor() or platform.machine(),
        "logical_cores": os.cpu_count(),
        "physical_cores": os.cpu_count(),
        "ram_gb": _cpu_ram_fallback(),
    }
    try:
        import psutil

        info["physical_cores"] = psutil.cpu_count(logical=False) or info["physical_cores"]
        info["logical_cores"] = psutil.cpu_count(logical=True) or info["logical_cores"]
        info["ram_gb"] = round(psutil.virtual_memory().total / 1e9, 1)
    except Exception:
        pass
    return info


def get_windows_gpus():
    if sys.platform != "win32":
        return []
    try:
        out = subprocess.run(
            [
                "powershell", "-NoProfile", "-Command",
                "Get-CimInstance Win32_VideoController | "
                "Select-Object Name, DriverVersion | ConvertTo-Json -Compress",
            ],
            capture_output=True, text=True, timeout=20,
        )
        data = json.loads(out.stdout or "[]")
        if isinstance(data, dict):
            data = [data]
        # Buang virtual display adapter (bukan GPU fisik)
        return [
            {"name": g.get("Name"), "driver": g.get("DriverVersion")}
            for g in data
            if g.get("Name") and "Virtual" not in g.get("Name", "")
        ]
    except Exception:
        return []


def get_nvidia_info():
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        out = subprocess.run(
            [
                exe,
                "--query-gpu=name,memory.total,memory.free,driver_version",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True, text=True, timeout=15,
        )
        if out.returncode != 0 or not out.stdout.strip():
            return None
        name, total, free, driver = [p.strip() for p in out.stdout.strip().splitlines()[0].split(",")]
        return {
            "name": name,
            "vram_mb": int(total),
            "vram_free_mb": int(free),
            "driver": driver,
        }
    except Exception:
        return None


def get_onnx_info():
    try:
        import onnxruntime as ort

        return {
            "available_providers": ort.get_available_providers(),
            "device": ort.get_device(),
        }
    except Exception:
        return {"available_providers": [], "device": "CPU"}


def candidate_providers(available):
    """Provider terurut sesuai ketersediaan runtime; CPU selalu terakhir."""
    ordered = [p for p in PROVIDER_ORDER if p in available]
    if "CPUExecutionProvider" not in ordered:
        ordered.append("CPUExecutionProvider")
    return ordered


def choose_model(first_provider, cpu, nvidia):
    """Pilih model rembg berdasarkan backend, RAM, core, VRAM."""
    override = os.getenv("BG_MODEL")
    if override:
        return override
    ram = cpu.get("ram_gb") or 0
    cores = cpu.get("physical_cores") or cpu.get("logical_cores") or 0
    if first_provider == "CUDAExecutionProvider":
        vram = (nvidia or {}).get("vram_mb", 0)
        return "birefnet-general" if vram >= 6000 else "birefnet-general-lite"
    if first_provider in ("DmlExecutionProvider", "OpenVINOExecutionProvider", "ROCMExecutionProvider"):
        if ram >= 12:
            return "birefnet-general-lite"
        return "isnet-general-use" if ram >= 8 else "u2netp"
    # CPU polos
    if ram >= 16 and cores >= 8:
        return "birefnet-general-lite"
    return "isnet-general-use" if (ram >= 8 and cores >= 4) else "u2netp"


def recommended_package(nvidia, gpus):
    if nvidia:
        return 'pip install "rembg[gpu,cli]"'
    if gpus:
        return (
            'pip install "rembg[cpu,cli]"  # CPU dulu; '
            "accelerator Intel/AMD (DirectML/OpenVINO) = eksperimen tahap lanjut"
        )
    return 'pip install "rembg[cpu,cli]"'


def detect():
    cpu = get_cpu_info()
    gpus = get_windows_gpus()
    nvidia = get_nvidia_info()
    onnx = get_onnx_info()
    candidates = candidate_providers(onnx["available_providers"])
    model = choose_model(candidates[0], cpu, nvidia)
    return {
        "os": f"{platform.system()} {platform.release()}",
        "python": platform.python_version(),
        "cpu": cpu,
        "gpus": gpus,
        "nvidia": nvidia,
        "onnx": onnx,
        "provider_candidates": candidates,
        "model": model,
        "recommended_package": recommended_package(nvidia, gpus),
    }


if __name__ == "__main__":
    print(json.dumps(detect(), indent=2))
