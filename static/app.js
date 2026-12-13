"use strict";

const $ = (id) => document.getElementById(id);
const dropzone = $("dropzone"), fileInput = $("fileInput");
const queueSection = $("queueSection"), queueCount = $("queueCount"), queueList = $("queueList");
const filesSection = $("filesSection"), filesCount = $("filesCount"), filesList = $("filesList");
const modelSelect = $("modelSelect"), alphaToggle = $("alphaToggle"), autoCropToggle = $("autoCropToggle");
const cropModal = $("cropModal"), cropImg = $("cropImg"), cropStage = $("cropStage"), cropBox = $("cropBox");
const cropTitle = $("cropTitle"), cropDims = $("cropDims"), cropRemoveBtn = $("cropRemove"), cropApplyBtn = $("cropApply");
const cropCmW = $("cropCmW"), cropCmH = $("cropCmH"), cropPxW = $("cropPxW"), cropPxH = $("cropPxH"), cropDpi = $("cropDpi");
const btnProcess = $("btnProcess"), btnProcessText = $("btnProcessText"), spinner = $("spinner");
const btnStop = $("btnStop"), btnClearQueue = $("btnClearQueue");
const statusText = $("statusText"), errorBox = $("errorBox");
const progressWrap = $("progressWrap"), progressLabel = $("progressLabel"), progressPct = $("progressPct");
const progressBar = $("progressBar"), progressStage = $("progressStage"), progressFiles = $("progressFiles");
const resultSection = $("resultSection"), resultCount = $("resultCount"), resultGrid = $("resultGrid");
const selectAllCheckbox = $("selectAllCheckbox"), selectedCount = $("selectedCount");
const btnDownloadSelected = $("btnDownloadSelected"), btnDownloadSelectedText = $("btnDownloadSelectedText");
const btnReset = $("btnReset"), deviceBadge = $("deviceBadge");
const lightbox = $("lightbox"), lbImg = $("lbImg"), lbWrap = $("lbWrap"), lbMeta = $("lbMeta");
const lbDownload = $("lbDownload"), lbToggleSelect = $("lbToggleSelect");

const ICON_VIEW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const ICON_CROP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><polyline points="18 22 22 22 22 18"/><path d="M2 6h14a2 2 0 0 1 2 2v14"/></svg>';

let seq = 0;
let queue = [];            // semua entri: pending/processing/done/error
let selected = new Set();  // id entri terpilih untuk download
let processing = false;
let stopRequested = false;
let lbEntryId = null;
let lbBg = { type: "checker", color: "" };

// Latar preset per tampilan kartu. type checker = transparansi.
const BG_PRESETS = [
  { type: "checker", label: "Transparan", color: "" },
  { type: "white", label: "Putih", color: "#ffffff" },
  { type: "black", label: "Hitam", color: "#111111" },
  { type: "red", label: "Merah", color: "#dc2626" },
  { type: "blue", label: "Biru", color: "#2563eb" },
];

const fmtSize = (b) =>
  b < 1024 ? b + " B" : b < 1024 * 1024 ? (b / 1024).toFixed(1) + " KB" : (b / (1024 * 1024)).toFixed(1) + " MB";
const fmtTime = (sec) => {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s}`;
};
const outName = (file) => file.name.replace(/\.[^.]+$/, "") + "_no_bg.png";
const doneEntries = () => queue.filter((e) => e.status === "done");
const processable = () => queue.filter((e) => e.status === "pending" || e.status === "error");

function setError(msg) {
  errorBox.hidden = !msg;
  errorBox.textContent = msg || "";
}

function probeDims(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = url;
  });
}

function updateProcessBtn() {
  const n = processable().length;
  btnProcess.disabled = processing || n === 0;
  btnProcessText.textContent = n > 1 ? `Proses (${n} gambar)` : "Proses";
}

function setBusy(busy) {
  processing = busy;
  dropzone.classList.toggle("locked", busy);
  modelSelect.disabled = busy;
  alphaToggle.disabled = busy;
  btnClearQueue.disabled = busy;
  btnStop.hidden = !busy;
  btnStop.disabled = false;
  btnStop.textContent = "Berhenti";
  spinner.hidden = !busy;
  if (!busy) updateProcessBtn();
}

/* ---------- antrian ---------- */

function renderQueue() {
  const visible = queue.filter((e) => e.status !== "done");
  queueSection.hidden = visible.length === 0;
  queueCount.textContent = visible.length ? `(${visible.length})` : "";
  queueList.innerHTML = "";
  for (const entry of visible) {
    const item = document.createElement("div");
    item.className = "queue-item" + (entry.status === "processing" ? " processing" : "") +
      (entry.status === "error" ? " error" : "");

    const img = document.createElement("img");
    img.src = entry.thumbURL;
    img.alt = entry.file.name;
    item.appendChild(img);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "q-remove";
    rm.textContent = "✕";
    rm.title = "Hapus dari antrian";
    rm.disabled = entry.status === "processing";
    rm.addEventListener("click", () => removeEntry(entry.id));
    item.appendChild(rm);

    const name = document.createElement("p");
    name.className = "q-name";
    name.textContent = entry.file.name;
    name.title = entry.file.name;
    item.appendChild(name);

    const meta = document.createElement("p");
    meta.className = "q-meta";
    meta.textContent = fmtSize(entry.file.size) +
      (entry.w ? ` • ${entry.w}×${entry.h}` : "");
    item.appendChild(meta);

    const cropBtn = document.createElement("button");
    cropBtn.type = "button";
    cropBtn.className = "crop-btn";
    cropBtn.textContent = entry.cropFrac ? "✂ Crop ✓" : "✂ Crop";
    cropBtn.title = entry.cropFrac ? "Ubah/hapus crop" : "Crop area sebelum diproses";
    cropBtn.disabled = processing;
    cropBtn.addEventListener("click", () => openCrop(entry));
    item.appendChild(cropBtn);

    if (entry.status === "processing") {
      const st = document.createElement("p");
      st.className = "q-status";
      st.textContent = "Memproses…";
      item.appendChild(st);
    } else if (entry.status === "error") {
      const er = document.createElement("p");
      er.className = "q-error";
      er.textContent = entry.error || "Gagal";
      item.appendChild(er);
    }
    queueList.appendChild(item);
  }
  renderFiles();
  updateProcessBtn();
}

const FILE_STATUS = {
  pending: "Antri",
  processing: "Diproses…",
  done: "Selesai",
  error: "Gagal",
};

// Panel Files: SEMUA file terunggah, tetap tampil setelah selesai maupun
// setelah hasil direset. Klik thumbnail selesai -> lompat ke kartu hasilnya.
function renderFiles() {
  filesSection.hidden = queue.length === 0;
  filesCount.textContent = queue.length ? `(${queue.length})` : "";
  filesList.innerHTML = "";
  for (const entry of queue) {
    const item = document.createElement("div");
    item.className = "queue-item file-item" +
      (entry.status === "done" ? " done" : "") +
      (entry.status === "error" ? " error" : "");

    const img = document.createElement("img");
    img.src = entry.thumbURL;
    img.alt = entry.file.name;
    if (entry.status === "done") {
      img.title = "Lihat kartu hasil";
      img.addEventListener("click", () => {
        const first = entry.variants && entry.variants[0];
        if (first) first.el.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    item.appendChild(img);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "q-remove";
    rm.textContent = "✕";
    rm.title = "Hapus file dari panel Files";
    rm.disabled = entry.status === "processing";
    rm.addEventListener("click", () => removeEntry(entry.id));
    item.appendChild(rm);

    const name = document.createElement("p");
    name.className = "q-name";
    name.textContent = entry.file.name;
    name.title = entry.file.name;
    item.appendChild(name);

    const meta = document.createElement("p");
    meta.className = "q-meta";
    meta.textContent = fmtSize(entry.file.size) +
      (entry.w ? ` • ${entry.w}×${entry.h}` : "") +
      (entry.status === "done" && entry.resW ? ` → ${entry.resW}×${entry.resH}` : "");
    item.appendChild(meta);

    const st = document.createElement("p");
    st.className = "f-status " + entry.status;
    st.textContent = FILE_STATUS[entry.status] || entry.status;
    st.title = entry.error || "";
    item.appendChild(st);
    if (entry.status === "error" && entry.error) {
      const er = document.createElement("p");
      er.className = "q-error";
      er.textContent = entry.error;
      item.appendChild(er);
    }
    filesList.appendChild(item);
  }
}

function removeEntry(id) {
  if (processing) return;
  const i = queue.findIndex((e) => e.id === id);
  if (i < 0) return;
  const [entry] = queue.splice(i, 1);
  URL.revokeObjectURL(entry.thumbURL);
  if (entry.origThumbURL && entry.origThumbURL !== entry.thumbURL) {
    URL.revokeObjectURL(entry.origThumbURL);
  }
  if (entry.resultURL) URL.revokeObjectURL(entry.resultURL);
  (entry.variants || []).forEach((v) => v.el.remove());
  (entry.variants || []).forEach((v) => selected.delete(v.id));
  if (lbEntryId === id) closeLightbox();
  renderQueue();
  updateToolbar();
}

async function handleFiles(fileList) {
  if (processing) return;
  const files = [...fileList].filter(Boolean);
  const valid = files.filter((f) => f.type.startsWith("image/"));
  const skipped = files.length - valid.length;
  setError(skipped ? `${skipped} file dilewati karena bukan gambar.` : "");
  for (const file of valid) {
    const origThumbURL = URL.createObjectURL(file);
    const entry = {
      id: ++seq, file, status: "pending",
      thumbURL: origThumbURL, origThumbURL,
      croppedBlob: null, cropFrac: null, cropTargetPx: null, cropTargetDpi: 300, origW: 0, origH: 0,
      resultURL: null, resultBlob: null,
      duration: 0, w: 0, h: 0, resW: 0, resH: 0, error: "",
      variants: [],
    };
    queue.push(entry);
    probeDims(entry.thumbURL).then(({ w, h }) => {
      entry.w = w; entry.h = h; entry.origW = w; entry.origH = h;
      if (queue.includes(entry)) renderQueue();
    });
  }
  renderQueue();
}

/* ---------- kartu hasil ---------- */

function resultMetaText(entry) {
  return `${entry.duration.toFixed(1)} detik • ${fmtSize(entry.resultBlob.size)}` +
    (entry.resW ? ` • ${entry.resW}×${entry.resH}` : "");
}

/* ---------- unduhan per tampilan: latar dibakar ke PNG ---------- */

function outNameFor(entry, bg) {
  const base = entry.file.name.replace(/\.[^.]+$/, "");
  if (!bg || bg.type === "checker") return `${base}_no_bg.png`;
  const label = bg.type === "custom"
    ? `custom-${String(bg.color || "").replace("#", "")}`
    : bg.type;
  return `${base}_no_bg-${label}.png`;
}

function loadImageEl(url) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = url;
  });
}

// Blob PNG untuk satu tampilan: transparan = file asli; warna solid/custom
// digambar di canvas di belakang hasil (latar ikut terbawa saat diunduh).
// Crop otomatis PNG hasil ke kotak alpha (buang tepi transparan), padding 12px.
async function autoCropBlob(blob) {
  let url = null;
  try {
    url = URL.createObjectURL(blob);
    const img = await loadImageEl(url);
    const W = img.naturalWidth, H = img.naturalHeight;
    const scale = Math.min(1, 1600 / Math.max(W, H));
    const sw = Math.max(1, Math.round(W * scale));
    const sh = Math.max(1, Math.round(H * scale));
    const scan = document.createElement("canvas");
    scan.width = sw; scan.height = sh;
    const sctx = scan.getContext("2d", { willReadFrequently: true });
    sctx.drawImage(img, 0, 0, sw, sh);
    const data = sctx.getImageData(0, 0, sw, sh).data;
    let minX = sw, minY = sh, maxX = -1, maxY = -1;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (data[(y * sw + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return blob;
    const pad = 12;
    const x0 = Math.max(0, Math.floor(minX / scale) - pad);
    const y0 = Math.max(0, Math.floor(minY / scale) - pad);
    const x1 = Math.min(W, Math.ceil((maxX + 1) / scale) + pad);
    const y1 = Math.min(H, Math.ceil((maxY + 1) / scale) + pad);
    if (x0 <= 0 && y0 <= 0 && x1 >= W && y1 >= H) return blob;
    const out = document.createElement("canvas");
    out.width = x1 - x0; out.height = y1 - y0;
    out.getContext("2d").drawImage(img, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
    return (await new Promise((r) => out.toBlob(r, "image/png"))) || blob;
  } catch {
    return blob;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

async function variantBlob(entry, variant) {
  if (!variant || variant.bg.type === "checker") return entry.resultBlob;
  const img = await loadImageEl(entry.resultURL);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = variant.bg.color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

async function downloadVariant(entry, variant) {
  const blob = await variantBlob(entry, variant);
  const url = URL.createObjectURL(blob);
  triggerDownload(url, outNameFor(entry, variant.bg));
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function applyBg(el, bg) {
  el.classList.remove("checker", "white", "black");
  el.style.backgroundColor = "";
  if (bg.type === "checker") el.classList.add("checker");
  else el.style.backgroundColor = bg.color;
}

function setVariantBg(variant, bg) {
  variant.bg = { ...bg };
  applyBg(variant.thumb, variant.bg);
  variant.dots.forEach((d) =>
    d.classList.toggle("active", d.dataset.bgType === bg.type));
  variant.colorInput.classList.toggle("active", bg.type === "custom");
}

function updateVariantRemoveButtons(entry) {
  const many = entry.variants.length > 1;
  entry.variants.forEach((v) => { if (v.removeBtn) v.removeBtn.hidden = !many; });
}

function removeVariant(entry, variant) {
  if (entry.variants.length < 2) return;
  entry.variants = entry.variants.filter((v) => v !== variant);
  selected.delete(variant.id);
  variant.el.remove();
  updateVariantRemoveButtons(entry);
  updateToolbar();
}

// Satu hasil bisa tampil sebagai beberapa kartu (variant) dengan latar
// berbeda-beda. "+ Tampilan" menduplikasi kartu; file PNG-nya sama.
function appendResultCard(entry, bg = { type: "checker", color: "" }) {
  const variant = { id: ++seq, bg: { ...bg }, dots: [], colorInput: null, el: null, thumb: null, check: null, removeBtn: null };
  selected.add(variant.id);

  const card = document.createElement("article");
  card.className = "result-card" + (selected.has(variant.id) ? " selected" : "");
  variant.el = card;

  const thumb = document.createElement("div");
  thumb.className = "thumb-wrap";
  applyBg(thumb, variant.bg);
  thumb.title = "Klik untuk memilih";
  thumb.addEventListener("click", () => toggleSelect(variant.id));
  variant.thumb = thumb;

  const img = document.createElement("img");
  img.src = entry.resultURL;
  img.alt = entry.file.name;
  thumb.appendChild(img);

  const check = document.createElement("input");
  check.type = "checkbox";
  check.className = "select-check";
  check.checked = selected.has(variant.id);
  check.title = "Pilih untuk download terpilih";
  check.addEventListener("click", (e) => e.stopPropagation());
  check.addEventListener("change", () => setSelect(variant.id, check.checked));
  thumb.appendChild(check);
  variant.check = check;

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const viewBtn = document.createElement("button");
  viewBtn.type = "button";
  viewBtn.className = "icon-btn";
  viewBtn.title = "Lihat ukuran penuh";
  viewBtn.innerHTML = ICON_VIEW;
  viewBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openLightbox(entry.id, variant);
  });
  actions.appendChild(viewBtn);

  const dl = document.createElement("button");
  dl.type = "button";
  dl.className = "icon-btn";
  dl.title = "Download PNG dengan latar tampilan ini";
  dl.innerHTML = ICON_DL;
  dl.addEventListener("click", async (e) => {
    e.stopPropagation();
    await downloadVariant(entry, variant);
  });
  actions.appendChild(dl);

  const cropBtn = document.createElement("button");
  cropBtn.type = "button";
  cropBtn.className = "icon-btn";
  cropBtn.title = "Crop file hasil ini";
  cropBtn.innerHTML = ICON_CROP;
  cropBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openResultCrop(entry, variant);
  });
  actions.appendChild(cropBtn);

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "icon-btn";
  removeBtn.textContent = "✕";
  removeBtn.title = "Hapus tampilan ini (file hasil tetap ada)";
  removeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    removeVariant(entry, variant);
  });
  actions.appendChild(removeBtn);
  variant.removeBtn = removeBtn;

  thumb.appendChild(actions);
  card.appendChild(thumb);

  const body = document.createElement("div");
  body.className = "card-body";
  const nm = document.createElement("p");
  nm.className = "card-name";
  nm.textContent = entry.file.name;
  nm.title = entry.file.name;
  body.appendChild(nm);
  const meta = document.createElement("p");
  meta.className = "card-meta";
  meta.textContent = resultMetaText(entry);
  body.appendChild(meta);

  const bgBar = document.createElement("div");
  bgBar.className = "card-bg";
  bgBar.addEventListener("click", (e) => e.stopPropagation());
  const bgLabel = document.createElement("span");
  bgLabel.className = "bg-label";
  bgLabel.textContent = "Latar:";
  bgBar.appendChild(bgLabel);
  for (const preset of BG_PRESETS) {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "bg-dot" + (preset.type === "checker" ? " dot-checker" : "") +
      (variant.bg.type === preset.type ? " active" : "");
    dot.dataset.bgType = preset.type;
    dot.title = preset.label;
    if (preset.color) dot.style.backgroundColor = preset.color;
    dot.addEventListener("click", () => setVariantBg(variant, preset));
    bgBar.appendChild(dot);
    variant.dots.push(dot);
  }
  const colorInput = document.createElement("input");
  colorInput.type = "color";
  colorInput.className = "bg-color" + (variant.bg.type === "custom" ? " active" : "");
  colorInput.value = variant.bg.type === "custom" ? variant.bg.color : "#ff0000";
  colorInput.title = "Warna bebas…";
  colorInput.addEventListener("input", () =>
    setVariantBg(variant, { type: "custom", color: colorInput.value }));
  bgBar.appendChild(colorInput);
  variant.colorInput = colorInput;

  const dupBtn = document.createElement("button");
  dupBtn.type = "button";
  dupBtn.className = "dup-btn";
  dupBtn.textContent = "+ Tampilan";
  dupBtn.title = "Tampilkan hasil yang sama sebagai kartu baru dengan latar lain";
  dupBtn.addEventListener("click", () => appendResultCard(entry, variant.bg));
  bgBar.appendChild(dupBtn);
  body.appendChild(bgBar);

  card.appendChild(body);

  const last = entry.variants[entry.variants.length - 1];
  entry.variants.push(variant);
  if (last && last.el.isConnected) last.el.after(card);
  else resultGrid.appendChild(card);
  updateVariantRemoveButtons(entry);
  updateToolbar();
  return variant;
}

function findVariant(variantId) {
  for (const entry of doneEntries()) {
    const variant = (entry.variants || []).find((v) => v.id === variantId);
    if (variant) return { entry, variant };
  }
  return null;
}

// Seleksi berlaku per TAMPILAN (varian), bukan per file: satu file boleh
// sebagian tampilannya terpilih saja.
function setSelect(variantId, on) {
  const found = findVariant(variantId);
  if (!found) return;
  if (on) selected.add(variantId); else selected.delete(variantId);
  found.variant.el.classList.toggle("selected", on);
  found.variant.check.checked = on;
  updateToolbar();
  if (lbVariant && lbVariant.id === variantId) syncLightboxToggle();
}

function toggleSelect(variantId) {
  setSelect(variantId, !selected.has(variantId));
}

function updateToolbar() {
  const done = doneEntries();
  const allVariants = done.flatMap((e) => e.variants || []);
  const sel = allVariants.filter((v) => selected.has(v.id)).length;
  resultSection.hidden = done.length === 0;
  resultCount.textContent = done.length
    ? (allVariants.length !== done.length
      ? `(${done.length} file • ${allVariants.length} tampilan)`
      : `(${done.length})`)
    : "";
  selectedCount.textContent = allVariants.length ? `(${sel} dari ${allVariants.length})` : "";
  selectAllCheckbox.checked = allVariants.length > 0 && sel === allVariants.length;
  selectAllCheckbox.indeterminate = sel > 0 && sel < allVariants.length;
  btnDownloadSelected.disabled = sel === 0;
  btnDownloadSelectedText.textContent = sel ? `Download Terpilih (${sel} file)` : "Download Terpilih";
}

selectAllCheckbox.addEventListener("change", () => {
  const on = selectAllCheckbox.checked;
  for (const e of doneEntries()) {
    (e.variants || []).forEach((v) => setSelect(v.id, on));
  }
});

/* ---------- progress bar realtime (tahap nyata dari server) ---------- */

const STAGE_LABEL = {
  queued: "Menyiapkan…",
  session: "Memuat model…",
  inference: "Inferensi AI…",
  alpha: "Alpha matting tepi…",
  encode: "Menyimpan hasil…",
  done: "Selesai",
  error: "Gagal",
};

// Awal segmen tiap tahap: bar tidak mengklaim persen di dalam tahap
// yang sedang berjalan (inferensi solver tidak punya persen) —
// hanya berpindah saat tahap benar-benar selesai di server.
// Segmen [awal, akhir] tiap tahap dalam satu item. Di dalam segmen bar
// bergerak mulus mengikuti elapsed vs durasi rata-rata tahap (expected_ms
// dari server), asimtotis ke 97% segmen — tahap yang benar-benar selesai
// selalu dikonfirmasi status server, bukan tebakan timer semata.
const STAGE_SEGMENTS = {
  alpha: { queued: [0, 0.02], session: [0.02, 0.08], inference: [0.08, 0.45], alpha: [0.45, 0.85], encode: [0.85, 0.97] },
  plain: { queued: [0, 0.02], session: [0.02, 0.08], inference: [0.08, 0.97], alpha: [0.08, 0.97], encode: [0.97, 1] },
};

function stagePart(stage, alphaOn, elapsedMs, expectedMs, subPct = null) {
  if (stage === "done" || stage === "error") return 1;
  const seg = (alphaOn ? STAGE_SEGMENTS.alpha : STAGE_SEGMENTS.plain)[stage] || [0, 0.02];
  let part = seg[0];
  if (subPct != null) {
    part = seg[0] + (seg[1] - seg[0]) * Math.max(0, Math.min(1, subPct));
  }
  if (expectedMs) {
    // Padukan dengan interpolasi EMA: maju terus walau solver sedang di
    // fase tanpa callback (ichol). Ambil yang lebih maju dari keduanya.
    const ratio = 1 - Math.exp(-3 * (elapsedMs / expectedMs));
    part = Math.max(part, seg[0] + (seg[1] - seg[0]) * Math.min(0.97, ratio));
  }
  return Math.min(seg[1], part);
}

function setProgress({ index, total, name, stage, elapsedSec, alphaOn, stageElapsedMs = 0, expectedMs = null, subPct = null, subLabel = null }) {
  const pct = Math.max(0, Math.min(100,
    Math.round(((index + stagePart(stage, alphaOn, stageElapsedMs, expectedMs, subPct)) / total) * 100)));
  progressWrap.hidden = false;
  progressLabel.textContent =
    `Memproses ${index + 1} dari ${total}: ${name} • ${fmtTime(elapsedSec)}`;
  progressStage.textContent = subLabel || STAGE_LABEL[stage] || stage;
  progressFiles.textContent = `${index} dari ${total} selesai`;
  progressPct.textContent = `${pct}%`;
  progressBar.style.width = `${pct}%`;
  progressBar.classList.toggle("active", stage !== "done" && stage !== "error");
}

function hideProgress() {
  progressWrap.hidden = true;
  progressBar.style.width = "0%";
  progressBar.classList.remove("active");
}

/* ---------- proses berurutan ---------- */

async function processBatch() {
  if (processing) return;
  const batch = processable();
  if (!batch.length) return;
  setError("");
  stopRequested = false;
  setBusy(true);
  batch.forEach((e) => { e.status = "pending"; e.error = ""; });
  renderQueue();

  for (let i = 0; i < batch.length; i++) {
    if (stopRequested) break;
    const entry = batch[i];
    entry.status = "processing";
    renderQueue();
    const started = performance.now();
    const elapsed = () => Math.floor((performance.now() - started) / 1000);
    try {
      const form = new FormData();
      form.append("file", entry.croppedBlob || entry.file, entry.file.name);
      form.append("model", modelSelect.value);
      form.append("alpha_matting", String(alphaToggle.checked));
      const created = await fetch("/api/jobs", { method: "POST", body: form });
      if (!created.ok) {
        let detail = `Server error ${created.status}`;
        try { detail = (await created.json()).detail || detail; } catch { /* abaikan */ }
        throw new Error(detail);
      }
      const { job_id } = await created.json();
      // Polling tahap nyata dari server sampai job selesai/gagal.
      while (true) {
        const sj = await fetch(`/api/jobs/${job_id}`);
        if (!sj.ok) throw new Error(`Server error ${sj.status} saat memeriksa status.`);
        const job = await sj.json();
        setProgress({
          index: i, total: batch.length, name: entry.file.name,
          stage: job.stage, elapsedSec: elapsed(),
          alphaOn: alphaToggle.checked,
          stageElapsedMs: job.stage_elapsed_ms || 0,
          expectedMs: job.expected_ms || null,
          subPct: job.sub_pct ?? null,
          subLabel: job.sub_label || null,
        });
        btnProcessText.textContent = `Memproses… ${fmtTime(elapsed())}`;
        if (job.stage === "done") break;
        if (job.stage === "error") throw new Error(job.error || "Proses gagal di server.");
        await new Promise((r) => setTimeout(r, 200));
      }
      const rr = await fetch(`/api/jobs/${job_id}/result`);
      if (!rr.ok) {
        let detail = `Server error ${rr.status}`;
        try { detail = (await rr.json()).detail || detail; } catch { /* abaikan */ }
        throw new Error(detail);
      }
      entry.resultBlob = await rr.blob();
      if (autoCropToggle.checked) entry.resultBlob = await autoCropBlob(entry.resultBlob);
      entry.duration = (performance.now() - started) / 1000;
      if (entry.resultURL) URL.revokeObjectURL(entry.resultURL);
      entry.resultURL = URL.createObjectURL(entry.resultBlob);
      const dims = await probeDims(entry.resultURL);
      entry.resW = dims.w; entry.resH = dims.h;
      entry.status = "done";
      appendResultCard(entry);
      entry.variants[0].el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      entry.status = "error";
      entry.error = err.message === "Failed to fetch"
        ? "Tidak bisa terhubung ke server."
        : err.message;
    } finally {
      renderQueue();
      updateToolbar();
    }
  }

  setBusy(false);
  hideProgress();
  loadDeviceBadge(false);
  const gagal = batch.filter((e) => e.status === "error").length;
  const pending = processable().length;
  statusText.textContent =
    (stopRequested ? `Berhenti. ` : "Selesai. ") +
    `${doneEntries().length} gambar berhasil` +
    (gagal ? `, ${gagal} gagal (tetap di antrian, bisa dicoba lagi)` : "") +
    (pending && stopRequested ? `, ${pending} belum diproses — klik Proses untuk lanjut.` : "");
}

btnProcess.addEventListener("click", processBatch);

btnStop.addEventListener("click", () => {
  stopRequested = true;
  btnStop.disabled = true;
  btnStop.textContent = "Berhenti…";
  statusText.textContent = "Menunggu gambar saat ini selesai, lalu berhenti…";
});

const revokeEntry = (e) => {
  URL.revokeObjectURL(e.thumbURL);
  if (e.origThumbURL && e.origThumbURL !== e.thumbURL) URL.revokeObjectURL(e.origThumbURL);
  if (e.resultURL) URL.revokeObjectURL(e.resultURL);
};

btnClearQueue.addEventListener("click", () => {
  if (processing) return;
  const keep = queue.filter((e) => e.status === "done");
  queue.filter((e) => e.status !== "done").forEach(revokeEntry);
  queue = keep;
  renderQueue();
});

/* ---------- download terpilih (ZIP) ---------- */

function triggerDownload(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

btnDownloadSelected.addEventListener("click", async () => {
  // Tiap tampilan (kartu) terpilih = 1 file di ZIP, dengan latarnya
  // masing-masing; tampilan yang tidak dipilih tidak ikut terunduh.
  const chosen = [];
  for (const entry of doneEntries()) {
    (entry.variants || []).forEach((variant) => {
      if (selected.has(variant.id)) chosen.push({ entry, variant });
    });
  }
  if (!chosen.length) return;
  btnDownloadSelected.disabled = true;
  btnDownloadSelectedText.textContent = "Membuat ZIP…";
  try {
    if (window.JSZip) {
      const zip = new JSZip();
      const used = new Set();
      for (const { entry, variant } of chosen) {
        let name = outNameFor(entry, variant.bg);
        let n = 1;
        const baseName = name.replace(/\.png$/, "");
        while (used.has(name)) name = `${baseName}_${n++}.png`;
        used.add(name);
        zip.file(name, await variantBlob(entry, variant));
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      triggerDownload(url, "hasil_terpilih.zip");
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } else {
      // Fallback tanpa JSZip: unduh satu per satu (browser mungkin meminta izin).
      for (const { entry, variant } of chosen) {
        await downloadVariant(entry, variant);
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  } finally {
    updateToolbar();
  }
});

/* ---------- lightbox ---------- */

function syncLightboxToggle() {
  lbToggleSelect.textContent = lbVariant && selected.has(lbVariant.id)
    ? "Batal pilih kartu ini" : "Pilih kartu ini";
}

let lbVariant = null;

function openLightbox(id, variant = null) {
  const entry = queue.find((e) => e.id === id);
  if (!entry || entry.status !== "done") return;
  lbEntryId = id;
  lbVariant = variant && entry.variants.includes(variant)
    ? variant
    : entry.variants[0] || null;
  lbBg = lbVariant ? { ...lbVariant.bg } : { type: "checker", color: "" };
  lbImg.src = entry.resultURL;
  lbWrap.className = "lb-wrap";
  applyBg(lbWrap, lbBg);
  lbMeta.textContent = `${entry.file.name} • ${resultMetaText(entry)}`;
  syncLightboxToggle();
  lightbox.hidden = false;
}

function closeLightbox() {
  lightbox.hidden = true;
  lbEntryId = null;
  lbVariant = null;
}

function stepLightbox(dir) {
  const done = doneEntries();
  const i = done.findIndex((e) => e.id === lbEntryId);
  if (i < 0) return;
  const next = done[(i + dir + done.length) % done.length];
  openLightbox(next.id, next.variants[0] || null);
}

$("lbClose").addEventListener("click", closeLightbox);
$("lbPrev").addEventListener("click", () => stepLightbox(-1));
$("lbNext").addEventListener("click", () => stepLightbox(1));
lbToggleSelect.addEventListener("click", () => { if (lbVariant) toggleSelect(lbVariant.id); });
lbDownload.addEventListener("click", async () => {
  const entry = queue.find((e) => e.id === lbEntryId);
  if (entry && lbVariant) await downloadVariant(entry, lbVariant);
});
lightbox.addEventListener("click", (e) => { if (e.target === lightbox) closeLightbox(); });
document.addEventListener("keydown", (e) => {
  if (lightbox.hidden) return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowLeft") stepLightbox(-1);
  if (e.key === "ArrowRight") stepLightbox(1);
});

/* ---------- crop manual per file ---------- */

let cropEntry = null;
let cropFrac = null;   // {x,y,w,h} dalam fraksi 0..1 dari gambar asli
let cropAspect = 0;    // 0 = bebas
let cropDrag = null;
let cropMode = "source"; // "source" = crop file asli sebelum proses, "result" = crop file hasil
let cropResultVariant = null;
let cropTargetPx = null;  // ukuran output eksak {w,h} dalam piksel (dari cm/px)
let cropTargetDpi = 300;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function applyAspectTo(f) {
  if (!cropAspect) return f;
  // Rasio target dalam piksel; fraksi tinggi = fraksi lebar / (rasio * NH/NW)
  const pxRatio = cropAspect * (cropImg.naturalHeight / cropImg.naturalWidth);
  f.h = f.w / pxRatio;
  if (f.y + f.h > 1) { f.h = 1 - f.y; f.w = f.h * pxRatio; }
  if (f.x + f.w > 1) { f.w = 1 - f.x; f.h = f.w / pxRatio; }
  return f;
}

function renderCropBox() {
  if (!cropFrac) {
    cropBox.hidden = true;
    cropApplyBtn.disabled = true;
    cropDims.textContent = cropImg.naturalWidth
      ? `Gambar penuh: ${cropImg.naturalWidth} × ${cropImg.naturalHeight} px — seret di gambar untuk memilih area`
      : "";
    return;
  }
  cropApplyBtn.disabled = false;
  const sr = cropStage.getBoundingClientRect();
  cropBox.hidden = false;
  cropBox.style.left = `${cropFrac.x * sr.width}px`;
  cropBox.style.top = `${cropFrac.y * sr.height}px`;
  cropBox.style.width = `${cropFrac.w * sr.width}px`;
  cropBox.style.height = `${cropFrac.h * sr.height}px`;
  const ow = Math.round(cropFrac.w * cropImg.naturalWidth);
  const oh = Math.round(cropFrac.h * cropImg.naturalHeight);
  cropDims.textContent = cropTargetPx
    ? `Seleksi: ${ow} × ${oh} px → Output: ${cropTargetPx.w} × ${cropTargetPx.h} px (${(cropTargetPx.w / cropTargetDpi * 2.54).toFixed(1)} × ${(cropTargetPx.h / cropTargetDpi * 2.54).toFixed(1)} cm @${cropTargetDpi} DPI)`
    : `Hasil crop: ${ow} × ${oh} px`;
}

function fracAt(e) {
  const r = cropImg.getBoundingClientRect();
  return {
    x: clamp01((e.clientX - r.left) / r.width),
    y: clamp01((e.clientY - r.top) / r.height),
  };
}

function openCrop(entry) {
  if (processing) return;
  cropEntry = entry;
  cropMode = "source";
  cropResultVariant = null;
  cropStage.classList.remove("checker", "white", "black");
  cropStage.style.backgroundColor = "";
  cropTitle.textContent = entry.file.name;
  cropAspect = 0;
  document.querySelectorAll("#cropPresets .swatch").forEach((b) =>
    b.classList.toggle("active", b.dataset.ratio === ""));
  cropRemoveBtn.hidden = !entry.cropFrac;
  // Tanpa crop sebelumnya: mulai TANPA kotak agar drag pertama menggambar
  // seleksi baru (kotak penuh akan terjebak mode "move" dan tak berubah).
  cropFrac = entry.cropFrac ? { ...entry.cropFrac } : null;
  cropTargetPx = entry.cropTargetPx ? { ...entry.cropTargetPx } : null;
  cropTargetDpi = entry.cropTargetDpi || 300;
  cropDpi.value = String(cropTargetDpi);
  if (cropTargetPx) {
    cropPxW.value = cropTargetPx.w; cropPxH.value = cropTargetPx.h;
    cropCmW.value = (cropTargetPx.w / cropTargetDpi * 2.54).toFixed(1);
    cropCmH.value = (cropTargetPx.h / cropTargetDpi * 2.54).toFixed(1);
  }
  cropImg.onload = renderCropBox;
  cropImg.src = entry.origThumbURL;
  cropModal.hidden = false;
  if (cropImg.complete && cropImg.naturalWidth) renderCropBox();
}

// Crop pada FILE HASIL (setelah background dihapus). Menerapkan crop
// mengganti resultBlob entri — semua tampilan/varian kartu ikut terpotong
// dan unduhan memakai hasil terpotong. Latar editor mengikuti kartu asal.
function openResultCrop(entry, variant) {
  if (processing || entry.status !== "done") return;
  cropEntry = entry;
  cropMode = "result";
  cropResultVariant = variant || (entry.variants && entry.variants[0]) || null;
  cropTitle.textContent = `${entry.file.name} — hasil`;
  cropAspect = 0;
  document.querySelectorAll("#cropPresets .swatch").forEach((b) =>
    b.classList.toggle("active", b.dataset.ratio === ""));
  cropRemoveBtn.hidden = true;
  cropFrac = null;
  cropTargetPx = null;
  cropImg.onload = renderCropBox;
  cropImg.src = entry.resultURL;
  cropModal.hidden = false;
  applyBg(cropStage, cropResultVariant ? cropResultVariant.bg : { type: "checker", color: "" });
  if (cropImg.complete && cropImg.naturalWidth) renderCropBox();
}

function closeCrop() {
  cropModal.hidden = true;
  cropEntry = null;
  cropDrag = null;
}

cropStage.addEventListener("pointerdown", (e) => {
  if (!cropEntry || processing) return;
  const p = fracAt(e);
  const inside = cropFrac &&
    p.x >= cropFrac.x && p.x <= cropFrac.x + cropFrac.w &&
    p.y >= cropFrac.y && p.y <= cropFrac.y + cropFrac.h;
  const mode = e.target.classList?.contains("crop-handle") ? "resize"
    : inside ? "move" : "draw";
  cropDrag = { mode, start: p, orig: cropFrac ? { ...cropFrac } : null };
  try { cropStage.setPointerCapture(e.pointerId); } catch { /* pointer sintetis */ }
  e.preventDefault();
});

cropStage.addEventListener("pointermove", (e) => {
  if (!cropDrag) return;
  const p = fracAt(e);
  const { mode, start, orig } = cropDrag;
  let f;
  if (mode === "move") {
    f = {
      ...orig,
      x: clamp01(Math.min(Math.max(orig.x + (p.x - start.x), 0), 1 - orig.w)),
      y: clamp01(Math.min(Math.max(orig.y + (p.y - start.y), 0), 1 - orig.h)),
    };
  } else if (mode === "resize") {
    f = applyAspectTo({
      x: orig.x, y: orig.y,
      w: clamp01(p.x - orig.x) || 0.02,
      h: clamp01(p.y - orig.y) || 0.02,
    });
  } else {
    f = applyAspectTo({
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    });
  }
  cropFrac = f;
  renderCropBox();
});

function endCropDrag() {
  if (!cropDrag) return;
  if (cropDrag.mode === "draw" && cropFrac &&
      (cropFrac.w < 0.02 || cropFrac.h < 0.02)) {
    cropFrac = cropDrag.orig;
  }
  cropDrag = null;
  renderCropBox();
}
cropStage.addEventListener("pointerup", endCropDrag);
cropStage.addEventListener("pointercancel", endCropDrag);
window.addEventListener("resize", () => { if (!cropModal.hidden) renderCropBox(); });

// Ukuran output eksak (cm via DPI, atau piksel langsung). Kotak seleksi
// dibuat sebesar target dalam piksel asli bila muat, bila tidak seleksi
// diperkecil mengikuti rasio target (output tetap diskalakan ke target
// saat diterapkan).
function applyExactSize(tw, th) {
  if (!cropImg.naturalWidth || !(tw > 0) || !(th > 0)) return;
  cropTargetPx = { w: Math.round(tw), h: Math.round(th) };
  cropAspect = cropTargetPx.w / cropTargetPx.h;
  document.querySelectorAll("#cropPresets .swatch").forEach((b) => b.classList.remove("active"));
  const NW = cropImg.naturalWidth, NH = cropImg.naturalHeight;
  const scale = Math.min(1, NW / cropTargetPx.w, NH / cropTargetPx.h);
  const fw = (cropTargetPx.w * scale) / NW;
  const fh = (cropTargetPx.h * scale) / NH;
  const cx = cropFrac ? cropFrac.x + cropFrac.w / 2 : 0.5;
  const cy = cropFrac ? cropFrac.y + cropFrac.h / 2 : 0.5;
  cropFrac = {
    x: Math.max(0, Math.min(1 - fw, cx - fw / 2)),
    y: Math.max(0, Math.min(1 - fh, cy - fh / 2)),
    w: fw, h: fh,
  };
  renderCropBox();
}

function useCmSize() {
  const w = parseFloat(cropCmW.value), h = parseFloat(cropCmH.value);
  if (!(w > 0 && h > 0)) return;
  cropTargetDpi = parseInt(cropDpi.value) || 300;
  applyExactSize(Math.round(w / 2.54 * cropTargetDpi), Math.round(h / 2.54 * cropTargetDpi));
}

function usePxSize() {
  const w = parseInt(cropPxW.value), h = parseInt(cropPxH.value);
  if (!(w > 0 && h > 0)) return;
  cropTargetDpi = parseInt(cropDpi.value) || 300;
  applyExactSize(w, h);
}

$("cropUseCm").addEventListener("click", useCmSize);
$("cropUsePx").addEventListener("click", usePxSize);
cropDpi.addEventListener("change", () => {
  cropTargetDpi = parseInt(cropDpi.value) || 300;
  renderCropBox();
});
document.querySelectorAll("#cropSizePresets .swatch").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [w, h] = btn.dataset.cm.split("x").map(Number);
    cropCmW.value = w; cropCmH.value = h;
    useCmSize();
  });
});

document.querySelectorAll("#cropPresets .swatch").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#cropPresets .swatch").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    cropTargetPx = null;
    cropAspect = btn.dataset.ratio
      ? btn.dataset.ratio.split("/").reduce((a, b) => a / b)
      : 0;
    if (cropAspect && cropImg.naturalWidth) {
      if (!cropFrac) {
        // Belum ada seleksi: buat kotak rasio terpusat sebesar mungkin.
        const pxRatio = cropAspect * (cropImg.naturalHeight / cropImg.naturalWidth);
        let fw = 1, fh = fw / pxRatio;
        if (fh > 1) { fh = 1; fw = pxRatio; }
        cropFrac = { x: (1 - fw) / 2, y: (1 - fh) / 2, w: fw, h: fh };
      } else {
        cropFrac = applyAspectTo({ ...cropFrac });
      }
      renderCropBox();
    }
  });
});

$("cropApply").addEventListener("click", async () => {
  if (!cropEntry || !cropFrac) return;
  const entry = cropEntry;
  if (cropMode === "result") {
    const rbmp = await createImageBitmap(entry.resultBlob);
    const rsx = cropFrac.x * rbmp.width, rsy = cropFrac.y * rbmp.height;
    const rsw = Math.max(1, Math.round(cropFrac.w * rbmp.width));
    const rsh = Math.max(1, Math.round(cropFrac.h * rbmp.height));
    const rcanvas = document.createElement("canvas");
    rcanvas.width = rsw; rcanvas.height = rsh;
    rcanvas.getContext("2d").drawImage(rbmp, rsx, rsy, rsw, rsh, 0, 0, rsw, rsh);
    if (rbmp.close) rbmp.close();
    let rout = rcanvas;
    if (cropTargetPx && (cropTargetPx.w !== rcanvas.width || cropTargetPx.h !== rcanvas.height)) {
      rout = document.createElement("canvas");
      rout.width = cropTargetPx.w; rout.height = cropTargetPx.h;
      const rctx = rout.getContext("2d");
      rctx.imageSmoothingEnabled = true; rctx.imageSmoothingQuality = "high";
      rctx.drawImage(rcanvas, 0, 0, rout.width, rout.height);
    }
    const rblob = await new Promise((r) => rout.toBlob(r, "image/png"));
    if (!rblob) return;
    if (entry.resultURL) URL.revokeObjectURL(entry.resultURL);
    entry.resultBlob = rblob;
    entry.resultURL = URL.createObjectURL(rblob);
    entry.resW = rout.width; entry.resH = rout.height;
    (entry.variants || []).forEach((v) => {
      const im = v.el.querySelector(".thumb-wrap img");
      if (im) im.src = entry.resultURL;
      const mt = v.el.querySelector(".card-meta");
      if (mt) mt.textContent = resultMetaText(entry);
    });
    closeCrop();
    renderQueue();
    return;
  }
  const bmp = await createImageBitmap(entry.file);
  const sx = cropFrac.x * bmp.width, sy = cropFrac.y * bmp.height;
  const sw = Math.max(1, Math.round(cropFrac.w * bmp.width));
  const sh = Math.max(1, Math.round(cropFrac.h * bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = sw; canvas.height = sh;
  canvas.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  if (bmp.close) bmp.close();
  let outCanvas = canvas;
  if (cropTargetPx && (cropTargetPx.w !== canvas.width || cropTargetPx.h !== canvas.height)) {
    outCanvas = document.createElement("canvas");
    outCanvas.width = cropTargetPx.w; outCanvas.height = cropTargetPx.h;
    const octx = outCanvas.getContext("2d");
    octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = "high";
    octx.drawImage(canvas, 0, 0, outCanvas.width, outCanvas.height);
  }
  const type = entry.file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise((r) =>
    outCanvas.toBlob(r, type, type === "image/png" ? undefined : 0.92));
  if (!blob) return;
  if (entry.thumbURL !== entry.origThumbURL) URL.revokeObjectURL(entry.thumbURL);
  entry.croppedBlob = blob;
  entry.cropFrac = { ...cropFrac };
  entry.cropTargetPx = cropTargetPx ? { ...cropTargetPx } : null;
  entry.cropTargetDpi = cropTargetDpi;
  entry.thumbURL = URL.createObjectURL(blob);
  entry.w = outCanvas.width; entry.h = outCanvas.height;
  entry.status = "pending";
  entry.error = "";
  closeCrop();
  renderQueue();
});

cropRemoveBtn.addEventListener("click", () => {
  if (!cropEntry) return;
  const entry = cropEntry;
  if (entry.thumbURL !== entry.origThumbURL) URL.revokeObjectURL(entry.thumbURL);
  entry.thumbURL = entry.origThumbURL;
  entry.croppedBlob = null;
  entry.cropFrac = null;
  entry.cropTargetPx = null;
  entry.w = entry.origW; entry.h = entry.origH;
  entry.status = "pending";
  entry.error = "";
  closeCrop();
  renderQueue();
});

$("cropCancel").addEventListener("click", closeCrop);
cropModal.addEventListener("click", (e) => { if (e.target === cropModal) closeCrop(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !cropModal.hidden) closeCrop();
});

/* ---------- reset hasil (file di panel Files TETAP ada) ---------- */

btnReset.addEventListener("click", () => {
  if (processing) return;
  // Hanya hasil yang dibersihkan. Semua file tetap di panel Files dengan
  // thumbnail aslinya, status kembali ke Antri untuk diproses ulang.
  for (const e of queue) {
    if (e.resultURL) URL.revokeObjectURL(e.resultURL);
    e.resultURL = null;
    e.resultBlob = null;
    e.status = "pending";
    e.error = "";
    e.duration = 0;
    e.resW = 0;
    e.resH = 0;
    e.variants = [];
  }
  selected.clear();
  resultGrid.innerHTML = "";
  fileInput.value = "";
  setError("");
  statusText.textContent =
    "Hasil dibersihkan. Semua file tetap di panel Files — klik Proses untuk memproses ulang.";
  renderQueue();
  updateToolbar();
});

/* ---------- input file / drag / paste ---------- */

dropzone.addEventListener("click", () => { if (!processing) fileInput.click(); });
dropzone.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && !processing) {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  handleFiles(fileInput.files);
  fileInput.value = "";
});

["dragenter", "dragover"].forEach((name) =>
  dropzone.addEventListener(name, (e) => { e.preventDefault(); dropzone.classList.add("dragging"); }));
["dragleave", "drop"].forEach((name) =>
  dropzone.addEventListener(name, (e) => { e.preventDefault(); dropzone.classList.remove("dragging"); }));
dropzone.addEventListener("drop", (e) => handleFiles(e.dataTransfer.files));

window.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.items || [])]
    .filter((i) => i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter(Boolean);
  if (files.length) handleFiles(files);
});

/* ---------- badge perangkat ---------- */

/* ---------- monitor perangkat (CPU/RAM realtime via SSE) ---------- */

const monitorChart = $("monitorChart");
const chipCpu = $("chipCpu"), chipRam = $("chipRam"), chipProc = $("chipProc");
const chipFreq = $("chipFreq"), chipGpu = $("chipGpu");

let metricSamples = [];
let lastMetricT = 0;

function updateMonitorChips() {
  const s = metricSamples[metricSamples.length - 1];
  if (!s) return;
  chipCpu.textContent = `CPU ${s.cpu.toFixed(0)}%`;
  chipRam.textContent = `RAM ${s.ram_used_gb}/${s.ram_total_gb} GB (${s.ram_pct}%)`;
  chipProc.textContent = `Proses ${s.proc_mem_gb} GB`;
  chipFreq.textContent = s.freq_mhz ? `CPU ${(s.freq_mhz / 1000).toFixed(2)} GHz` : "CPU GHz —";
  chipGpu.textContent = s.gpu_pct != null
    ? `GPU ${s.gpu_name || ""} ${s.gpu_pct}%${s.gpu_mem_mb != null ? ` • ${s.gpu_mem_mb} MB` : ""}`
    : `GPU ${s.gpu_name || "—"}: tidak tersedia`;
}

function drawMonitor() {
  const ctx = monitorChart.getContext("2d");
  const W = monitorChart.width, H = monitorChart.height;
  ctx.clearRect(0, 0, W, H);
  ctx.font = "11px system-ui";
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = 8 + (1 - pct / 100) * (H - 24);
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(34, y); ctx.lineTo(W, y); ctx.stroke();
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`${pct}%`, 4, y + 3);
  }
  const data = metricSamples.slice(-120);
  if (!data.length) return;
  const plot = (key, color, fillStyle) => {
    const pts = data.map((s, i) => [
      34 + (W - 40) * (data.length === 1 ? 0 : i / (data.length - 1)),
      8 + (1 - Math.min(100, Math.max(0, s[key] || 0)) / 100) * (H - 24),
    ]);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    if (fillStyle && pts.length > 1) {
      ctx.lineTo(pts[pts.length - 1][0], H - 16);
      ctx.lineTo(pts[0][0], H - 16);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
  };
  plot("ram_pct", "#16a34a", "rgb(22 163 74 / .08)");
  plot("cpu", "#2563eb", "rgb(37 99 235 / .10)");
}

function pushSamples(list) {
  if (!list || !list.length) return;
  for (const s of list) {
    if (s.t > lastMetricT) { metricSamples.push(s); lastMetricT = s.t; }
  }
  if (metricSamples.length > 240) metricSamples.splice(0, metricSamples.length - 240);
  updateMonitorChips();
  drawMonitor();
}

function connectMetrics() {
  if (typeof EventSource === "undefined") {
    fetch("/api/metrics").then((r) => r.json())
      .then((d) => pushSamples(d.samples)).catch(() => {});
    return;
  }
  const es = new EventSource("/api/metrics/stream");
  es.onmessage = (e) => {
    try { pushSamples(JSON.parse(e.data).samples); } catch { /* abaikan */ }
  };
  // EventSource reconnect otomatis; tidak perlu handler error khusus.
}

$("monitorToggle").addEventListener("click", () => {
  const body = $("monitorBody");
  body.hidden = !body.hidden;
  $("monitorToggle").textContent = body.hidden ? "▸" : "▾";
  if (!body.hidden) drawMonitor();
});

async function loadDeviceBadge(syncSelect = true) {
  try {
    const info = await (await fetch("/api/device")).json();
    const gpuName = info.nvidia?.name || info.gpus?.[0]?.name || "";
    deviceBadge.textContent = gpuName
      ? `${info.provider_label}: ${gpuName}`
      : `${info.provider_label} • ${info.cpu?.name || ""}`;
    deviceBadge.classList.toggle("gpu", info.provider_active !== "CPUExecutionProvider");
    deviceBadge.title =
      `Model aktif: ${info.current_model || info.model}\nProvider aktif: ${info.provider_active}` +
      (info.fallback_reason ? `\nFallback: ${info.fallback_reason}` : "");
    if (syncSelect && info.default_model_key) modelSelect.value = info.default_model_key;
  } catch {
    deviceBadge.textContent = "backend tidak diketahui";
  }
}
loadDeviceBadge(true);
connectMetrics();
drawMonitor();
renderQueue();
updateToolbar();
