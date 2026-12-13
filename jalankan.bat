@echo off
chcp 65001 >nul
title SMOORB - Hapus background dari komputermu
cd /d "%~dp0"

rem --- 1. Pastikan virtual environment ada ---
if not exist ".venv\Scripts\python.exe" (
    echo [Setup] Membuat virtual environment...
    py -3.13 -m venv .venv
    if errorlevel 1 (
        echo [Error] Gagal membuat venv. Pastikan Python 3.13 terinstall ^(py launcher^).
        pause
        exit /b 1
    )
    echo [Setup] Menginstall dependency ^(sekali saja, bisa beberapa menit^)...
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [Error] Install gagal. Cek koneksi internet, lalu jalankan file ini lagi.
        pause
        exit /b 1
    )
)

call ".venv\Scripts\activate.bat"

rem --- 2. Cek port 8000 sudah dipakai server lain? ---
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue) { exit 1 } else { exit 0 }"
if errorlevel 1 (
    echo [Info] Server SUDAH jalan di http://localhost:8000 - membuka browser...
    start "" http://localhost:8000
    pause
    exit /b 0
)

rem --- 3. Buka browser sebentar lagi (server butuh waktu start) ---
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 4; Start-Process http://localhost:8000"

rem --- 4. Jalankan server di window ini ---
echo [Info] Server jalan di http://localhost:8000 - Tekan Ctrl+C untuk berhenti.
python -m uvicorn app:app --host 127.0.0.1 --port 8000

echo.
echo [Info] Server berhenti.
pause
