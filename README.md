# SMOORB

*Hapus background dari komputermu.*

Web app lokal: upload satu/banyak foto → klik **Proses** → hasil transparan
tampil sebagai kartu → download PNG (satuan atau ZIP).
Berjalan 100% di laptop sendiri, gratis, tanpa cloud. Backend AI otomatis
memilih GPU (CUDA/ROCm/DirectML/OpenVINO) bila tersedia, jika tidak memakai CPU.

## Cara jalan (Windows)

Cara termudah: double-click **`jalankan.bat`**. Script itu akan membuat
`.venv` (butuh Python 3.13 via `py` launcher), menginstall
`requirements.txt` sekali saja, mengecek port 8000, lalu menjalankan server
dan membuka browser. Tekan `Ctrl+C` untuk berhenti. Bila server ternyata
sudah jalan di port 8000, script hanya membuka browser.

Manual:

```powershell
py -3.13 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Cek hardware & backend yang akan dipakai (opsional)
python device_detect.py

# Jalankan server
python -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Buka <http://localhost:8000> di browser. Download model pertama kali otomatis
(butuh internet sekali saja); setelah itu bisa offline. Session model default
dimuat saat startup (bisa lama pada download pertama), dan `/api/remove`
menjawab `503` selama session belum siap.

> Laptop ber-GPU NVIDIA: ganti `rembg[cpu,cli]` di `requirements.txt` menjadi
> `rembg[gpu,cli]` lalu install ulang. Detektor akan memilih CUDA otomatis dan
> memverifikasi provider benar-benar aktif (bukan diam-diam jatuh ke CPU).

## Fitur halaman

- **Unggah banyak file**: drag & drop, klik dropzone (bisa banyak per
  pemilihan), atau tempel dari clipboard (`Ctrl+V`). Non-gambar dilewati.
- **Antrian berurutan**: tiap file jadi kartu antrian (thumbnail, nama,
  ukuran, dimensi). Tombol **Proses**, **Berhenti** (berhenti setelah foto
  yang sedang diproses selesai), dan **Bersihkan Antrian**. File yang gagal
  tetap di antrian dan bisa dicoba lagi dengan klik **Proses** lagi.
- **Panel Files**: semua file terunggah tetap tampil setelah selesai maupun
  setelah hasil direset, dengan statusnya (Antri/Diproses/Selesai/Gagal).
  Klik thumbnail yang selesai untuk lompat ke kartu hasilnya.
- **Progress realtime**: bar berpindah per tahap nyata server
  (`queued → session → inference → alpha → encode`) sambil menampilkan
  `N dari M` file dan waktu berjalan. Di dalam tahap alpha, progres solver
  juga dilaporkan per iterasi; di tahap lain bar diinterpolasi dari rata-rata
  durasi tahap sebelumnya (EMA per model+mode alpha).
- **Crop manual per file** (tombol ✂ di kartu antrian): seret untuk memilih
  area pada gambar asli — sebelum diproses — dengan preset rasio (Bebas,
  1:1, 4:3, 3:2, 16:9, 3:4, 2:3, 9:16) atau ukuran output eksak dalam cm
  (300/150/96/72 DPI) atau piksel, termasuk preset cm 4×3 s.d. 15×10.
  Tombol ✂ di kartu hasil mengcrop file hasil sebaliknya (semua tampilan
  kartu itu ikut terpotong).
- **Crop otomatis hasil** (checkbox, aktif secara default): hasil PNG
  dipotong di browser ke kotak alpha objek (+ padding 12px), membuang tepi
  transparan.
- **Kartu hasil & banyak tampilan**: satu hasil bisa diduplikasi jadi
  beberapa kartu (**+ Tampilan**) yang masing-masing berlatar transparan,
  putih, hitam, merah, biru, atau warna bebas. Latar ikut **dibakar ke
  PNG** saat download. Nama file: `<nama>_no_bg.png` untuk transparan,
  `<nama>_no_bg-<latar>.png` untuk berlatar.
- **Download terpilih (ZIP)**: seleksi berlaku per tampilan/kartu. Pilih
  kartu satu per satu atau **Pilih Semua**, lalu **Download Terpilih**
  mengunduh `hasil_terpilih.zip` (JSZip lokal). Bila ZIP tidak tersedia,
  browser mengunduh file satu per satu.
- **Lightbox**: klik 👁 di kartu untuk melihat ukuran penuh; navigasi
  dengan tombol ‹ › atau `←`/`→`, tutup dengan `Esc`; dari sini bisa
  download PNG berlatar tampilan itu atau memilih/batal memilih kartu.
- **Ulangi Semua**: hanya membersihkan hasil; semua file tetap di panel
  Files dengan status kembali ke Antri untuk diproses ulang.
- **Badge perangkat** di header: provider aktif + nama GPU/CPU. Hover untuk
  melihat model aktif, provider yang diminta vs aktif, dan alasan fallback
  bila ada.
- **Monitor Perangkat**: grafik CPU & RAM realtime (buffer 2 menit terakhir,
  sampel tiap 0,5 detik, via SSE) plus chip CPU%, RAM terpakai/total,
  memori proses server, frekuensi CPU, dan GPU. Persentase/VRAM GPU hanya
  terisi bila `pynvml` terpasang (NVIDIA; tidak termasuk di
  `requirements.txt`), selain itu chip GPU hanya menampilkan nama GPU.
  Panel bisa disembunyikan dengan tombol ▾.

## Endpoint

Frontend memakai alur **jobs**: `POST /api/jobs` → polling
`GET /api/jobs/{id}` → ambil hasil sekali di `GET /api/jobs/{id}/result`.

| Method | Path | Fungsi |
|---|---|---|
| GET | `/` | Halaman web |
| GET | `/api/device` | Info hardware, provider aktif/diminta, `fallback_reason`, session siap/tidak, `current_model`, `default_model_key`, daftar model UI |
| GET | `/api/metrics` | Sampel monitor terakhir (maks 240 sampel × 0,5 dtk = 2 menit): `cpu`, `ram_pct`, `ram_used_gb`, `proc_mem_gb`, `freq_mhz`, `gpu_pct`, `gpu_mem_mb`, `gpu_name` |
| GET | `/api/metrics/stream` | Sama seperti di atas, tapi SSE realtime (`text/event-stream`); event pertama kirim semua sampel, berikutnya hanya sampel baru |
| POST | `/api/jobs` | Buat job proses. Body `multipart/form-data`: `file`, `model` (`cepat`/`seimbang`/`hd`/`portrait`/`general`, default `seimbang`), `alpha_matting` (`true`/`false`, default `false`) → `{"job_id": ...}` |
| GET | `/api/jobs/{job_id}` | Status job: `stage` (`queued`/`session`/`inference`/`alpha`/`encode`/`done`/`error`), `error`, `done`, `has_result`, `stage_elapsed_ms`, `expected_ms` (rata-rata tahap dari EMA; `null` bila belum ada riwayat), `sub_pct`/`sub_label` (progres dalam tahap alpha) |
| GET | `/api/jobs/{job_id}/result` | PNG hasil transparan. `409` bila belum selesai, `500` bila job error, `404` bila job tidak dikenal (mis. server restart). Hasil hanya bisa diambil **satu kali**, lalu job dihapus |
| POST | `/api/remove` | Sama seperti `/api/jobs` tapi sinkron, langsung balas PNG. Dipakai sebagai fallback sederhana; UI utama memakai jobs |

Validasi upload (kedua jalur POST): file lebih dari batas
`BG_MAX_UPLOAD_MB` → `413`; bukan gambar valid → `400`; model tidak dikenal →
`400`; `/api/remove` saat startup belum selesai → `503`.

## Pilihan konfigurasi (environment variable)

| Variabel | Default | Fungsi |
|---|---|---|
| `BG_MODEL` | otomatis per spek | Paksa model rembg tertentu (mis. `isnet-general-use`) |
| `BG_MAX_UPLOAD_MB` | `25` | Batas ukuran upload |
| `OMP_NUM_THREADS` | jumlah physical core | Diatur otomatis server dari deteksi CPU bila variabel ini belum terisi |

## Model

- Model dipilih otomatis dari hasil `device_detect`: CUDA dengan VRAM
  ≥ 6 GB → `birefnet-general`, CUDA lain → `birefnet-general-lite`;
  DirectML/OpenVINO/ROCm: RAM ≥ 12 GB → `birefnet-general-lite`, RAM ≥ 8 GB →
  `isnet-general-use`, di bawah itu `u2netp`; CPU polos: RAM ≥ 16 GB &
  core ≥ 8 → `birefnet-general-lite`, RAM ≥ 8 GB & core ≥ 4 →
  `isnet-general-use`, selainnya `u2netp`.
- Pilihan awal dropdown di halaman mengikuti rekomendasi otomatis itu
  (`default_model_key` dari `/api/device`); bila model hasil deteksi tidak
  ada di daftar UI, default-nya `seimbang`.
- Di halaman ada pilihan model: **Cepat** (`u2netp`), **Seimbang**
  (`isnet-general-use`), **HD** (`birefnet-general-lite`, sangat lambat di
  RAM 8GB — bisa ~menit per foto), **Portrait** (`birefnet-portrait`, khusus
  foto orang, berat), **Umum** (`birefnet-general`, kualitas tertinggi,
  sangat berat di CPU/RAM kecil). Ganti model memuat ulang session; hanya
  satu session aktif dalam satu waktu agar RAM aman, file model ter-cache
  di disk.
- Centang **tepi halus (alpha matting)** untuk rambut/bulu lebih natural;
  dihitung hanya pada pita tepi objek (trimap band) agar jauh lebih cepat,
  dan hasil dibatasi maks 1536px sisi (gambar ikut diperkecil ke batas itu).
  Bila solver pita gagal, fallback berurutan: alpha matting penuh dari mask
  yang sama → mask mentah. Bila pembuatan pita/mask awalnya gagal sama
  sekali, proses jatuh ke alpha matting penuh bawaan rembg.

## Struktur file

| File | Fungsi |
|---|---|
| `app.py` | Server FastAPI: endpoint, session rembg, jobs + progress tahap, sampler metrik |
| `device_detect.py` | Deteksi CPU/RAM/GPU/ONNX provider + pemilihan model; bisa dijalankan sendiri (`python device_detect.py`) |
| `static/index.html`, `static/app.js`, `static/style.css` | Halaman & logika UI (antrian, crop, tampilan, monitor, ZIP) |
| `static/jszip.min.js` | JSZip lokal untuk download terpilih sebagai ZIP |
| `static/Logo SMOORB.png` | Logo SMOORB di header halaman |
| `static/favicon.jpeg` | Favicon tab browser |
| `jalankan.bat` | Launcher Windows: buat `.venv` + install + jalankan server + buka browser |
| `install_dependencies.bat` | Install dependensi di komputer lain: cek Python 3.13, buat `.venv`, install `requirements.txt`, verifikasi import |
| `requirements.txt` | `fastapi`, `uvicorn[standard]`, `python-multipart`, `psutil`, `Pillow`, `rembg[cpu,cli]` |

## Catatan

- Akses dari HP di WiFi sama: jalankan dengan `--host 0.0.0.0`, buka
  `http://192.168.x.x:8000`. Hanya untuk jaringan rumah terpercaya — tidak
  ada login.
- Halaman `/` dan aset `/static` dikirim dengan `Cache-Control: no-store`
  agar UI tidak tertinggal satu versi dari server; muat ulang (F5) setelah
  mengganti `static/` bila tampilan terasa lama.
- Job disimpan hanya di memori server: restart server menghapus semua job
  yang belum diambil hasilnya.
- Batas decode gambar di server: `Image.MAX_IMAGE_PIXELS = 50.000.000`.
