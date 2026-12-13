@echo off
chcp 65001 >nul
title SMOORB - Install Dependencies
cd /d "%~dp0"

echo ============================================
echo  SMOORB - Install Dependencies
echo ============================================
echo.

rem --- 1. Cek Python 3.13 (py launcher) ---
where py >nul 2>nul
if errorlevel 1 (
    echo [Error] Python launcher ^(py^) tidak ditemukan.
    echo Install Python 3.13 dari https://www.python.org/downloads/
    echo dan centang "Add python.exe to PATH".
    pause
    exit /b 1
)
py -3.13 -c "import sys" >nul 2>nul
if errorlevel 1 (
    echo [Error] Python 3.13 tidak terpasang di komputer ini.
    echo Install dulu dari https://www.python.org/downloads/ ^(pilih 3.13^).
    pause
    exit /b 1
)

rem --- 2. Buat virtual environment bila belum ada ---
if not exist ".venv\Scripts\python.exe" (
    echo [Setup] Membuat virtual environment .venv ...
    py -3.13 -m venv .venv
    if errorlevel 1 (
        echo [Error] Gagal membuat virtual environment.
        pause
        exit /b 1
    )
) else (
    echo [Info] .venv sudah ada, dipakai ulang.
)

rem --- 3. Perbarui pip ---
echo.
echo [Setup] Memperbarui pip ...
".venv\Scripts\python.exe" -m pip install --upgrade pip

rem --- 4. Install semua dependensi dari requirements.txt ---
echo.
echo [Setup] Menginstall dependensi (bisa beberapa menit, butuh internet) ...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo [Error] Install dependensi gagal. Cek koneksi internet lalu jalankan lagi.
    pause
    exit /b 1
)

rem --- 5. Opsional: pynvml untuk monitor GPU NVIDIA ---
echo.
set /p NVML="Install pynvml untuk monitor GPU NVIDIA? (y/n): "
if /i "%NVML%"=="y" (
    ".venv\Scripts\python.exe" -m pip install pynvml
)

rem --- 6. Verifikasi import ---
echo.
echo [Check] Memverifikasi dependensi ...
".venv\Scripts\python.exe" -c "import fastapi, uvicorn, multipart, psutil, PIL, rembg, numpy, scipy, pymatting, onnxruntime; print('OK: semua dependensi utama bisa diimport')"
if errorlevel 1 (
    echo [Error] Verifikasi gagal - ada dependensi yang tidak terpasang benar.
    pause
    exit /b 1
)

echo.
echo ============================================
echo  Selesai. Jalankan jalankan.bat untuk mulai.
echo  Model AI diunduh otomatis saat server
echo  pertama kali dipakai (butuh internet).
echo ============================================
pause
