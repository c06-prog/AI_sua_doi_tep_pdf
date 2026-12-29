// ScanText Studio - Frontend Logic (AI Assistant, Direct Drag/Resize & Smart Auto-Fit)

const state = {
  sessionId: null,
  filename: "",
  pages: [], // { index, width, height, url, origImg, inpaintedImg, words: [], boxes: [], scanned: false }
  currentPageIndex: 0,
  selectedBoxId: null,
  hoveredWordId: null,
  hoveredBoxId: null,
  hoveredHandle: null,
  zoom: 1,
  showBoxes: true,
  drawMode: false,
  eyedropperMode: false,
  dragStart: null,
  dragCurrent: null,
  activeTransform: null, // { mode: 'move'|'left'|'right'|'font', startPt, initBox }
  ocrWorker: null,
  lastAiMatches: [],
};

// DOM Elements
const fileInput = document.getElementById("fileInput");
const btnScanPage = document.getElementById("btnScanPage");
const btnAddBox = document.getElementById("btnAddBox");
const chkShowBoxes = document.getElementById("chkShowBoxes");
const btnDownloadPng = document.getElementById("btnDownloadPng");
const btnExportPdf = document.getElementById("btnExportPdf");

const statusBar = document.getElementById("statusBar");
const statusText = document.getElementById("statusText");
const progressBar = document.getElementById("progressBar");

const pageList = document.getElementById("pageList");
const pageCountBadge = document.getElementById("pageCountBadge");
const editedCountBadge = document.getElementById("editedCountBadge");
const addPageInput = document.getElementById("addPageInput");
const btnPastePage = document.getElementById("btnPastePage");

const emptyDropzone = document.getElementById("emptyDropzone");
const canvasScroll = document.getElementById("canvasScroll");
const canvasWrapper = document.getElementById("canvasWrapper");
const mainCanvas = document.getElementById("mainCanvas");
const overlayCanvas = document.getElementById("overlayCanvas");
const mainCtx = mainCanvas.getContext("2d");
const overlayCtx = overlayCanvas.getContext("2d");

const btnZoomOut = document.getElementById("btnZoomOut");
const btnZoomIn = document.getElementById("btnZoomIn");
const btnZoomFit = document.getElementById("btnZoomFit");
const zoomLabel = document.getElementById("zoomLabel");

// AI Assistant Elements
const txtAiCommand = document.getElementById("txtAiCommand");
const btnAiRun = document.getElementById("btnAiRun");
const aiResultInfo = document.getElementById("aiResultInfo");

// Inspector Elements
const noSelectionState = document.getElementById("noSelectionState");
const inspectorForm = document.getElementById("inspectorForm");
const txtContent = document.getElementById("txtContent");
const lblOriginalText = document.getElementById("lblOriginalText");
const btnCaseUpper = document.getElementById("btnCaseUpper");
const btnCaseTitle = document.getElementById("btnCaseTitle");
const btnCaseLower = document.getElementById("btnCaseLower");
const inpColor = document.getElementById("inpColor");
const inpColorHex = document.getElementById("inpColorHex");
const btnEyedropper = document.getElementById("btnEyedropper");
const inpFontSize = document.getElementById("inpFontSize");
const btnSizeDown = document.getElementById("btnSizeDown");
const btnSizeUp = document.getElementById("btnSizeUp");
const selFontFamily = document.getElementById("selFontFamily");
const btnBold = document.getElementById("btnBold");
const btnItalic = document.getElementById("btnItalic");
const rngItalicAngle = document.getElementById("rngItalicAngle");
const lblItalicAngle = document.getElementById("lblItalicAngle");
const rngRotation = document.getElementById("rngRotation");
const lblRotation = document.getElementById("lblRotation");
const rngLetterSpacing = document.getElementById("rngLetterSpacing");
const lblLetterSpacing = document.getElementById("lblLetterSpacing");
const rngBlur = document.getElementById("rngBlur");
const lblBlur = document.getElementById("lblBlur");
const rngOpacity = document.getElementById("rngOpacity");
const lblOpacity = document.getElementById("lblOpacity");
const btnAlignLeft = document.getElementById("btnAlignLeft");
const btnAlignCenter = document.getElementById("btnAlignCenter");
const btnAlignRight = document.getElementById("btnAlignRight");
const chkAutoFit = document.getElementById("chkAutoFit");
const inpOffsetX = document.getElementById("inpOffsetX");
const inpOffsetY = document.getElementById("inpOffsetY");
const btnRevertBox = document.getElementById("btnRevertBox");

// Helpers
function showStatus(text, progress = 0) {
  statusBar.classList.remove("hidden");
  statusText.textContent = text;
  progressBar.style.width = `${Math.round(progress * 100)}%`;
}

function hideStatus() {
  statusBar.classList.add("hidden");
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function getCurrentPage() {
  return state.pages[state.currentPageIndex] || null;
}

function getSelectedBox() {
  const page = getCurrentPage();
  if (!page || !state.selectedBoxId) return null;
  return page.boxes.find((b) => b.id === state.selectedBoxId) || null;
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function toTitleCase(str) {
  return str.replace(/\S+/g, (w) => w.charAt(0).toLocaleUpperCase("vi-VN") + w.slice(1).toLocaleLowerCase("vi-VN"));
}

// File Upload & Drag-Drop
fileInput.addEventListener("change", (e) => {
  if (e.target.files.length > 0) handleUpload(e.target.files[0]);
});

emptyDropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  emptyDropzone.classList.add("dragover");
});

emptyDropzone.addEventListener("dragleave", () => {
  emptyDropzone.classList.remove("dragover");
});

emptyDropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  emptyDropzone.classList.remove("dragover");
  if (e.dataTransfer.files.length > 0) handleUpload(e.dataTransfer.files[0]);
});

function enableWorkspaceControls(hasPages) {
  pageCountBadge.textContent = state.pages.length;
  emptyDropzone.classList.toggle("hidden", hasPages);
  canvasWrapper.classList.toggle("hidden", !hasPages);
  btnScanPage.disabled = !hasPages;
  btnAddBox.disabled = !hasPages;
  btnDownloadPng.disabled = !hasPages;
  btnExportPdf.disabled = !hasPages;
  txtAiCommand.disabled = !hasPages;
  btnAiRun.disabled = !hasPages;
}

async function handleUpload(file) {
  showStatus(`Đang tải lên và tách trang "${file.name}"...`, 0.25);
  const formData = new FormData();
  formData.append("file", file);

  try {
    const res = await fetch("/api/upload", { method: "POST", body: formData });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();

    state.sessionId = data.session_id;
    state.filename = data.filename;
    state.pages = data.pages.map((p) => ({
      ...p,
      origImg: null,
      inpaintedImg: null,
      words: [],
      boxes: [],
      scanned: false,
    }));
    state.selectedBoxId = null;

    enableWorkspaceControls(state.pages.length > 0);
    renderPageThumbnails();
    await selectPage(0);
    fitZoom();
  } catch (err) {
    alert("Lỗi tải tệp: " + err.message);
  } finally {
    hideStatus();
  }
}

// Add pages from file picker or pasted image blob
async function appendFilesAsPages(fileList, insertAfterCurrent = false) {
  if (!fileList || fileList.length === 0) return;

  // If no session yet, upload the first file as a fresh document
  if (!state.sessionId) {
    await handleUpload(fileList[0]);
    if (fileList.length === 1) return;
    fileList = Array.from(fileList).slice(1);
  }

  showStatus("Đang thêm trang mới...", 0.35);
  try {
    const addedPages = [];
    for (const f of fileList) {
      const fd = new FormData();
      fd.append("file", f, f.name || "pasted.png");
      const res = await fetch(`/api/add-pages/${state.sessionId}`, { method: "POST", body: fd });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      for (const p of data.pages) {
        addedPages.push({
          ...p,
          origImg: null,
          inpaintedImg: null,
          words: [],
          boxes: [],
          scanned: false,
        });
      }
    }

    if (addedPages.length > 0) {
      const insertIdx = insertAfterCurrent ? state.currentPageIndex + 1 : state.pages.length;
      state.pages.splice(insertIdx, 0, ...addedPages);
      enableWorkspaceControls(true);
      renderPageThumbnails();
      await selectPage(insertIdx);
      fitZoom();
    }
  } catch (err) {
    alert("Lỗi thêm trang: " + err.message);
  } finally {
    hideStatus();
  }
}

addPageInput.addEventListener("change", (e) => {
  if (e.target.files.length > 0) {
    appendFilesAsPages(e.target.files, false);
    addPageInput.value = "";
  }
});

// Paste image (Ctrl+V anywhere outside text inputs, or click Dán ảnh)
document.addEventListener("paste", (e) => {
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea") return;

  const items = e.clipboardData?.items || [];
  const imageFiles = [];
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const blob = item.getAsFile();
      if (blob) imageFiles.push(blob);
    }
  }
  if (imageFiles.length > 0) {
    e.preventDefault();
    appendFilesAsPages(imageFiles, true);
  }
});

btnPastePage.addEventListener("click", async () => {
  try {
    if (!navigator.clipboard || !navigator.clipboard.read) {
      alert("Hãy nhấn tổ hợp phím Ctrl + V để dán ảnh từ bộ nhớ tạm thành trang mới.");
      return;
    }
    const items = await navigator.clipboard.read();
    const blobs = [];
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith("image/"));
      if (imgType) {
        const blob = await item.getType(imgType);
        blobs.push(new File([blob], "pasted.png", { type: imgType }));
      }
    }
    if (blobs.length > 0) {
      await appendFilesAsPages(blobs, true);
    } else {
      alert("Bộ nhớ tạm (Clipboard) hiện không có hình ảnh nào. Hãy copy ảnh hoặc chụp màn hình rồi dán lại (Ctrl + V).");
    }
  } catch {
    alert("Hãy nhấn Ctrl + V để dán trực tiếp ảnh từ bộ nhớ tạm thành trang mới.");
  }
});

async function duplicatePageAt(idx) {
  const srcPage = state.pages[idx];
  if (!srcPage || !state.sessionId) return;
  showStatus(`Đang nhân bản trang ${idx + 1}...`, 0.4);
  try {
    const res = await fetch(`/api/duplicate-page/${state.sessionId}/${srcPage.index}`, { method: "POST" });
    if (!res.ok) throw new Error(await res.text());
    const p = await res.json();
    const clonedPage = {
      ...p,
      origImg: srcPage.origImg,
      inpaintedImg: srcPage.inpaintedImg,
      words: JSON.parse(JSON.stringify(srcPage.words || [])),
      boxes: JSON.parse(JSON.stringify(srcPage.boxes || [])),
      scanned: srcPage.scanned,
    };
    state.pages.splice(idx + 1, 0, clonedPage);
    enableWorkspaceControls(true);
    renderPageThumbnails();
    await selectPage(idx + 1);
  } catch (err) {
    alert("Lỗi nhân bản trang: " + err.message);
  } finally {
    hideStatus();
  }
}

async function deletePageAt(idx) {
  if (idx < 0 || idx >= state.pages.length) return;
  state.pages.splice(idx, 1);

  if (state.pages.length === 0) {
    state.currentPageIndex = 0;
    state.selectedBoxId = null;
    enableWorkspaceControls(false);
    pageList.innerHTML = `<div class="empty-hint">Chưa có tài liệu nào.<br/>Tải PDF/Ảnh hoặc nhấn <b>Ctrl+V</b> để dán ảnh.</div>`;
    updateInspector();
    return;
  }

  const nextIdx = Math.min(idx, state.pages.length - 1);
  enableWorkspaceControls(true);
  renderPageThumbnails();
  await selectPage(nextIdx);
}

let draggedPageIdx = null;

function renderPageThumbnails() {
  pageList.innerHTML = "";
  pageCountBadge.textContent = state.pages.length;

  state.pages.forEach((p, idx) => {
    const div = document.createElement("div");
    div.className = `page-thumb ${idx === state.currentPageIndex ? "active" : ""}`;
    div.draggable = true;
    div.dataset.pageIdx = idx;

    div.innerHTML = `
      <div class="page-thumb-tools">
        <button class="thumb-tool-btn btn-dup-page" type="button" title="Copy / Nhân bản trang này">⧉</button>
        <button class="thumb-tool-btn danger btn-del-page" type="button" title="Xóa trang này">🗑</button>
      </div>
      <img src="${p.url}" alt="Trang ${idx + 1}" />
      <div class="page-thumb-label">
        <span>Trang ${idx + 1}</span>
        <span>${p.scanned ? "✓ Đã quét" : ""}</span>
      </div>
    `;

    div.addEventListener("click", (e) => {
      if (e.target.closest(".thumb-tool-btn")) return;
      selectPage(idx);
    });

    div.querySelector(".btn-dup-page").addEventListener("click", (e) => {
      e.stopPropagation();
      duplicatePageAt(idx);
    });

    div.querySelector(".btn-del-page").addEventListener("click", (e) => {
      e.stopPropagation();
      deletePageAt(idx);
    });

    // Drag & Drop Reorder
    div.addEventListener("dragstart", (e) => {
      draggedPageIdx = idx;
      div.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(idx));
    });

    div.addEventListener("dragend", () => {
      draggedPageIdx = null;
      div.classList.remove("dragging");
      document.querySelectorAll(".page-thumb").forEach((el) => {
        el.classList.remove("drag-over-top", "drag-over-bottom");
      });
    });

    div.addEventListener("dragover", (e) => {
      if (draggedPageIdx === null || draggedPageIdx === idx) return;
      e.preventDefault();
      const rect = div.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;
      div.classList.toggle("drag-over-top", isTop);
      div.classList.toggle("drag-over-bottom", !isTop);
    });

    div.addEventListener("dragleave", () => {
      div.classList.remove("drag-over-top", "drag-over-bottom");
    });

    div.addEventListener("drop", (e) => {
      if (draggedPageIdx === null || draggedPageIdx === idx) return;
      e.preventDefault();
      const rect = div.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;
      let targetIdx = isTop ? idx : idx + 1;

      const activePageObj = state.pages[state.currentPageIndex];
      const [moved] = state.pages.splice(draggedPageIdx, 1);
      if (draggedPageIdx < targetIdx) targetIdx -= 1;
      state.pages.splice(targetIdx, 0, moved);

      // Keep active selection pointing to the same page object
      const newActiveIdx = state.pages.indexOf(activePageObj);
      state.currentPageIndex = newActiveIdx >= 0 ? newActiveIdx : 0;
      draggedPageIdx = null;
      renderPageThumbnails();
    });

    pageList.appendChild(div);
  });
}

async function selectPage(idx) {
  state.currentPageIndex = idx;
  state.selectedBoxId = null;
  state.hoveredBoxId = null;
  state.hoveredWordId = null;
  aiResultInfo.classList.add("hidden");
  const page = getCurrentPage();
  if (!page) return;

  if (!page.origImg) {
    showStatus(`Đang tải trang ${idx + 1}...`, 0.5);
    page.origImg = await loadImage(page.url);
    hideStatus();
  }

  mainCanvas.width = page.width;
  mainCanvas.height = page.height;
  overlayCanvas.width = page.width;
  overlayCanvas.height = page.height;

  renderPageThumbnails();
  updateInspector();
  renderMainCanvas();
  renderOverlay();
}

// Zoom Controls
function applyZoom(newZoom) {
  state.zoom = Math.max(0.2, Math.min(2.5, newZoom));
  const page = getCurrentPage();
  if (page) {
    canvasWrapper.style.width = `${page.width * state.zoom}px`;
    canvasWrapper.style.height = `${page.height * state.zoom}px`;
    mainCanvas.style.width = `${page.width * state.zoom}px`;
    mainCanvas.style.height = `${page.height * state.zoom}px`;
    overlayCanvas.style.width = `${page.width * state.zoom}px`;
    overlayCanvas.style.height = `${page.height * state.zoom}px`;
  }
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
}

function fitZoom() {
  const page = getCurrentPage();
  if (!page) return;
  const availW = canvasScroll.clientWidth - 60;
  const availH = canvasScroll.clientHeight - 60;
  const scale = Math.min(availW / page.width, availH / page.height, 1.2);
  applyZoom(scale);
}

btnZoomIn.addEventListener("click", () => applyZoom(state.zoom + 0.15));
btnZoomOut.addEventListener("click", () => applyZoom(state.zoom - 0.15));
btnZoomFit.addEventListener("click", fitZoom);

// OCR Scanning (Word-level)
btnScanPage.addEventListener("click", scanCurrentPage);

async function getOcrWorker() {
  if (!state.ocrWorker) {
    state.ocrWorker = await Tesseract.createWorker("vie+eng", 1, {
      logger: (m) => {
        if (m.status === "recognizing text") {
          showStatus("Đang nhận diện từng chữ tiếng Việt...", 0.15 + m.progress * 0.75);
        } else if (m.status === "loading language traineddata") {
          showStatus("Đang tải dữ liệu ngôn ngữ OCR (lần đầu)...", 0.1);
        }
      },
    });
  }
  return state.ocrWorker;
}

async function scanCurrentPage() {
  const page = getCurrentPage();
  if (!page || !page.origImg) return false;

  btnScanPage.disabled = true;
  try {
    showStatus("Đang lọc nền màu & khởi tạo bộ quét OCR...", 0.05);
    const worker = await getOcrWorker();
    const ocrUrl = `/api/page-ocr/${state.sessionId}/${page.index}`;
    const { data } = await worker.recognize(ocrUrl);

    const words = [];
    let wIdx = 0;
    for (const line of data.lines || []) {
      for (const w of line.words || []) {
        if (!w.text || !w.text.trim() || w.confidence < 20) continue;
        words.push({
          id: `w_${Date.now()}_${wIdx++}`,
          x: w.bbox.x0,
          y: w.bbox.y0,
          w: Math.max(4, w.bbox.x1 - w.bbox.x0),
          h: Math.max(6, w.bbox.y1 - w.bbox.y0),
          text: w.text.trim(),
        });
      }
    }

    if (words.length === 0) {
      alert("Không tìm thấy văn bản rõ nét trên trang này.");
      return false;
    }

    page.words = words;
    page.scanned = true;
    renderPageThumbnails();
    renderOverlay();
    return true;
  } catch (err) {
    console.error(err);
    alert("Lỗi khi quét trang: " + err.message);
    return false;
  } finally {
    btnScanPage.disabled = false;
    hideStatus();
  }
}

// =====================================================================
// AI Assistant: Natural-language Find, Replace & Smart Auto-Align
// =====================================================================
btnAiRun.addEventListener("click", runAiCommand);
txtAiCommand.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runAiCommand();
  }
});

function applyAiMatchToPage(page, match) {
  let box = page.boxes.find(
    (b) => Math.abs(b.x - match.x) < 12 && Math.abs(b.y - match.y) < 12 && Math.abs(b.w - match.w) < 25
  );
  if (!box) {
    box = {
      id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      x: match.x,
      y: match.y,
      w: match.w,
      h: match.h,
      eraseRect: { x: match.x, y: match.y, w: match.w, h: match.h },
      originalText: match.matchedText,
      letterSpacing: 0,
      blur: 0.1,
      opacity: 0.96,
      offsetX: 0,
      offsetY: 0,
    };
    page.boxes.push(box);
  }

  Object.assign(box, match.style);
  box.text = match.newText;
  box.align = match.align || "left";
  box.autoFit = !!match.autoFit;
  box.maxWidth = match.maxWidth || match.w;
  box.hasRightNeighbor = !!match.hasRightNeighbor;
  box.edited = true;
  return box;
}

async function runAiCommand() {
  const page = getCurrentPage();
  const cmd = txtAiCommand.value.trim();
  if (!page || !cmd) return;

  btnAiRun.disabled = true;
  aiResultInfo.classList.add("hidden");
  aiResultInfo.classList.remove("error");

  try {
    if (!page.scanned || page.words.length === 0) {
      const ok = await scanCurrentPage();
      if (!ok) return;
    }

    showStatus("AI đang phân tích yêu cầu & tìm đoạn chữ phù hợp...", 0.65);
    const res = await fetch("/api/ai-command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: state.sessionId,
        page_index: page.index,
        command: cmd,
        words: page.words.map((w) => ({ id: w.id, x: w.x, y: w.y, w: w.w, h: w.h, text: w.text })),
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ detail: "Lỗi xử lý lệnh AI" }));
      throw new Error(errData.detail || "Không hiểu câu lệnh");
    }

    const data = await res.json();
    const matches = data.matches || [];
    state.lastAiMatches = matches;

    if (matches.length === 0) {
      aiResultInfo.classList.remove("hidden");
      aiResultInfo.classList.add("error");
      aiResultInfo.innerHTML = `Không tìm thấy đoạn nào khớp với <b>"${data.parsed.findText}"</b> trên trang này.`;
      return;
    }

    const replaceAll = data.parsed.directives?.replaceAll;
    let firstBox = null;
    if (replaceAll) {
      for (const m of matches) {
        const b = applyAiMatchToPage(page, m);
        if (!firstBox) firstBox = b;
      }
    } else {
      firstBox = applyAiMatchToPage(page, matches[0]);
    }

    state.selectedBoxId = firstBox.id;
    updateInspector();
    await refreshInpaint();
    renderOverlay();

    aiResultInfo.classList.remove("hidden");
    const extraBtns =
      !replaceAll && matches.length > 1
        ? `<div class="ai-match-actions">
             <button id="btnAiApplyAll" class="mini-btn" type="button">Áp dụng cả ${matches.length} vị trí</button>
             <button id="btnAiNextMatch" class="mini-btn" type="button">Vị trí khác (1/${matches.length})</button>
           </div>`
        : "";

    aiResultInfo.innerHTML = `
      <div>✓ Đã tìm thấy <b>${matches.length}</b> vị trí khớp "<b>${matches[0].matchedText}</b>" → sửa thành "<b>${firstBox.text}</b>"</div>
      ${extraBtns}
    `;

    const btnAll = document.getElementById("btnAiApplyAll");
    if (btnAll) {
      btnAll.addEventListener("click", async () => {
        matches.forEach((m) => applyAiMatchToPage(page, m));
        updateInspector();
        await refreshInpaint();
        renderOverlay();
        aiResultInfo.innerHTML = `<div>✓ Đã sửa đồng loạt cả <b>${matches.length}</b> vị trí!</div>`;
      });
    }

    let matchCursor = 0;
    const btnNext = document.getElementById("btnAiNextMatch");
    if (btnNext) {
      btnNext.addEventListener("click", async () => {
        page.boxes = page.boxes.filter((b) => b.id !== state.selectedBoxId);
        matchCursor = (matchCursor + 1) % matches.length;
        const nextBox = applyAiMatchToPage(page, matches[matchCursor]);
        state.selectedBoxId = nextBox.id;
        btnNext.textContent = `Vị trí khác (${matchCursor + 1}/${matches.length})`;
        updateInspector();
        await refreshInpaint();
        renderOverlay();
      });
    }
  } catch (err) {
    aiResultInfo.classList.remove("hidden");
    aiResultInfo.classList.add("error");
    aiResultInfo.textContent = err.message;
  } finally {
    btnAiRun.disabled = false;
    hideStatus();
  }
}

// Create & Analyze a Selection Box
async function createAndAnalyzeBox(x, y, w, h, text) {
  const page = getCurrentPage();
  if (!page) return;

  const newBox = {
    id: `box_${Date.now()}`,
    x,
    y,
    w,
    h,
    eraseRect: { x, y, w, h },
    originalText: text,
    text: text,
    edited: false,
    color: "#111111",
    fontSize: Math.round(h / 0.7),
    fontFamily: "Times New Roman",
    isBold: false,
    isItalic: false,
    italicAngle: 0,
    rotation: 0,
    letterSpacing: 0,
    blur: 0.1,
    opacity: 0.96,
    align: "left",
    autoFit: false,
    maxWidth: w,
    offsetX: 0,
    offsetY: 0,
  };

  showStatus("Đang nhận diện màu sắc, phông chữ, cỡ chữ, độ nghiêng...", 0.6);
  try {
    const res = await fetch("/api/analyze-styles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: state.sessionId,
        page_index: page.index,
        boxes: [{ id: newBox.id, x, y, w, h, text }],
      }),
    });
    if (res.ok) {
      const { styles } = await res.json();
      const st = styles[newBox.id];
      if (st) Object.assign(newBox, st);
    }
  } finally {
    hideStatus();
  }

  page.boxes.push(newBox);
  state.selectedBoxId = newBox.id;
  updateInspector();
  renderOverlay();
  txtContent.focus();
}

// Modes: Manual Box & Eyedropper
btnAddBox.addEventListener("click", () => {
  state.eyedropperMode = false;
  btnEyedropper.classList.remove("active");
  state.drawMode = !state.drawMode;
  btnAddBox.classList.toggle("active", state.drawMode);
  overlayCanvas.style.cursor = state.drawMode ? "crosshair" : "text";
});

btnEyedropper.addEventListener("click", () => {
  state.drawMode = false;
  btnAddBox.classList.remove("active");
  state.eyedropperMode = !state.eyedropperMode;
  btnEyedropper.classList.toggle("active", state.eyedropperMode);
  overlayCanvas.style.cursor = state.eyedropperMode ? "crosshair" : "text";
});

chkShowBoxes.addEventListener("change", (e) => {
  state.showBoxes = e.target.checked;
  renderOverlay();
});

function getCanvasCoords(e) {
  const rect = overlayCanvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / state.zoom,
    y: (e.clientY - rect.top) / state.zoom,
  };
}

function rectsIntersect(a, b) {
  return !(b.x > a.x + a.w || b.x + b.w < a.x || b.y > a.y + a.h || b.y + b.h < a.y);
}

function getWordsInDragRect() {
  const page = getCurrentPage();
  if (!page || !state.dragStart || !state.dragCurrent) return [];
  const selRect = {
    x: Math.min(state.dragStart.x, state.dragCurrent.x),
    y: Math.min(state.dragStart.y, state.dragCurrent.y),
    w: Math.abs(state.dragCurrent.x - state.dragStart.x),
    h: Math.abs(state.dragCurrent.y - state.dragStart.y),
  };
  return page.words.filter((w) => rectsIntersect(w, selRect));
}

// Hit-test resize/move handles of currently selected box
function hitTestSelectedHandle(pt) {
  const box = getSelectedBox();
  if (!box) return null;
  const tol = 8 / state.zoom;

  const leftHandle = { x: box.x, y: box.y + box.h / 2 };
  const rightHandle = { x: box.x + box.w, y: box.y + box.h / 2 };
  const fontHandle = { x: box.x + box.w, y: box.y + box.h };

  if (Math.hypot(pt.x - fontHandle.x, pt.y - fontHandle.y) <= tol + 2) return "font";
  if (Math.hypot(pt.x - leftHandle.x, pt.y - leftHandle.y) <= tol) return "left";
  if (Math.hypot(pt.x - rightHandle.x, pt.y - rightHandle.y) <= tol) return "right";
  if (pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h) return "move";
  return null;
}

overlayCanvas.addEventListener("mousedown", (e) => {
  const page = getCurrentPage();
  if (!page) return;
  const pt = getCanvasCoords(e);

  if (state.eyedropperMode) {
    const tmp = document.createElement("canvas");
    tmp.width = 1;
    tmp.height = 1;
    const tctx = tmp.getContext("2d");
    tctx.drawImage(page.origImg, Math.floor(pt.x), Math.floor(pt.y), 1, 1, 0, 0, 1, 1);
    const [r, g, b] = tctx.getImageData(0, 0, 1, 1).data;
    const hex = rgbToHex(r, g, b);
    inpColor.value = hex;
    inpColorHex.value = hex;
    applyBoxEdit((box) => (box.color = hex));

    state.eyedropperMode = false;
    btnEyedropper.classList.remove("active");
    overlayCanvas.style.cursor = "text";
    return;
  }

  // If clicking a handle or inside the selected box (and not in manual drawMode), start direct drag/resize
  if (!state.drawMode) {
    const handle = hitTestSelectedHandle(pt);
    const selBox = getSelectedBox();
    if (handle && selBox) {
      state.activeTransform = {
        mode: handle,
        startPt: pt,
        allowVertical: e.altKey,
        initBox: {
          x: selBox.x,
          y: selBox.y,
          w: selBox.w,
          h: selBox.h,
          fontSize: selBox.fontSize,
          offsetX: selBox.offsetX || 0,
          offsetY: selBox.offsetY || 0,
          maxWidth: selBox.maxWidth || selBox.w,
        },
      };
      return;
    }
  }

  state.dragStart = pt;
  state.dragCurrent = pt;
});

overlayCanvas.addEventListener("mousemove", (e) => {
  const page = getCurrentPage();
  if (!page) return;
  const pt = getCanvasCoords(e);

  // Active direct transform on selected box (drag left/right, resize left/right, resize font)
  if (state.activeTransform) {
    const box = getSelectedBox();
    if (!box) return;
    const { mode, startPt, initBox, allowVertical } = state.activeTransform;
    const dx = pt.x - startPt.x;
    const dy = pt.y - startPt.y;

    if (mode === "move") {
      // Slide horizontally along the original baseline (hold Alt to also nudge vertically)
      box.x = initBox.x + dx;
      if (allowVertical || e.altKey) {
        box.offsetY = Math.round(initBox.offsetY + dy);
        inpOffsetY.value = box.offsetY;
      }
      box.edited = true;
    } else if (mode === "left") {
      const newW = Math.max(20, initBox.w - dx);
      box.x = initBox.x + (initBox.w - newW);
      box.w = newW;
      box.maxWidth = newW;
      box.hasRightNeighbor = true; // Enforce auto-fit to dragged box width
      box.edited = true;
    } else if (mode === "right") {
      const newW = Math.max(20, initBox.w + dx);
      box.w = newW;
      box.maxWidth = newW;
      box.hasRightNeighbor = true; // Enforce auto-fit to dragged box width
      box.edited = true;
    } else if (mode === "font") {
      // Drag bottom-right corner to scale font size uniformly for the whole line/segment
      const scale = Math.max(0.5, (initBox.h + dy) / Math.max(initBox.h, 8));
      const newSize = Math.max(6, Math.min(200, Math.round(initBox.fontSize * scale)));
      box.fontSize = newSize;
      box.w = Math.max(20, initBox.w + dx);
      box.maxWidth = box.w;
      inpFontSize.value = newSize;
      box.edited = true;
    }

    scheduleInpaintAndRender();
    renderOverlay();
    return;
  }

  if (state.dragStart) {
    state.dragCurrent = pt;
    renderOverlay();
    return;
  }

  if (state.drawMode || state.eyedropperMode) return;

  // Cursor feedback for selected box handles
  const handle = hitTestSelectedHandle(pt);
  if (handle !== state.hoveredHandle) {
    state.hoveredHandle = handle;
    renderOverlay();
  }
  if (handle === "left" || handle === "right") {
    overlayCanvas.style.cursor = "ew-resize";
    return;
  }
  if (handle === "font") {
    overlayCanvas.style.cursor = "nwse-resize";
    return;
  }
  if (handle === "move") {
    overlayCanvas.style.cursor = "grab";
    return;
  }

  const hitBox = page.boxes.find(
    (b) => pt.x >= b.x - 2 && pt.x <= b.x + b.w + 2 && pt.y >= b.y - 2 && pt.y <= b.y + b.h + 2
  );
  const hitWord = !hitBox
    ? page.words.find((w) => pt.x >= w.x && pt.x <= w.x + w.w && pt.y >= w.y && pt.y <= w.y + w.h)
    : null;

  const newHoverBox = hitBox ? hitBox.id : null;
  const newHoverWord = hitWord ? hitWord.id : null;

  if (newHoverBox !== state.hoveredBoxId || newHoverWord !== state.hoveredWordId) {
    state.hoveredBoxId = newHoverBox;
    state.hoveredWordId = newHoverWord;
    overlayCanvas.style.cursor = hitBox ? "pointer" : hitWord ? "text" : "crosshair";
    renderOverlay();
  }
});

overlayCanvas.addEventListener("mouseup", async () => {
  if (state.activeTransform) {
    state.activeTransform = null;
    updateInspector();
    renderOverlay();
    return;
  }

  const page = getCurrentPage();
  if (!page || !state.dragStart || !state.dragCurrent) return;

  const x = Math.min(state.dragStart.x, state.dragCurrent.x);
  const y = Math.min(state.dragStart.y, state.dragCurrent.y);
  const w = Math.abs(state.dragCurrent.x - state.dragStart.x);
  const h = Math.abs(state.dragCurrent.y - state.dragStart.y);
  const clickPt = { ...state.dragStart };

  const matchedWords = !state.drawMode ? getWordsInDragRect() : [];

  state.dragStart = null;
  state.dragCurrent = null;

  if (state.drawMode) {
    state.drawMode = false;
    btnAddBox.classList.remove("active");
    overlayCanvas.style.cursor = "text";
    if (w >= 8 && h >= 8) {
      await createAndAnalyzeBox(x, y, w, h, "");
    } else {
      renderOverlay();
    }
    return;
  }

  if (w < 6 && h < 6) {
    const hitBox = page.boxes.find(
      (b) => clickPt.x >= b.x - 2 && clickPt.x <= b.x + b.w + 2 && clickPt.y >= b.y - 2 && clickPt.y <= b.y + b.h + 2
    );
    if (hitBox) {
      state.selectedBoxId = hitBox.id;
      updateInspector();
      renderOverlay();
      return;
    }

    const hitWord = page.words.find(
      (wd) => clickPt.x >= wd.x && clickPt.x <= wd.x + wd.w && clickPt.y >= wd.y && clickPt.y <= wd.y + wd.h
    );
    if (hitWord) {
      await createAndAnalyzeBox(hitWord.x, hitWord.y, hitWord.w, hitWord.h, hitWord.text);
      return;
    }

    state.selectedBoxId = null;
    updateInspector();
    renderOverlay();
    return;
  }

  if (matchedWords.length > 0) {
    matchedWords.sort((a, b) => {
      if (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.5) return a.y - b.y;
      return a.x - b.x;
    });

    const bx0 = Math.min(...matchedWords.map((wd) => wd.x));
    const by0 = Math.min(...matchedWords.map((wd) => wd.y));
    const bx1 = Math.max(...matchedWords.map((wd) => wd.x + wd.w));
    const by1 = Math.max(...matchedWords.map((wd) => wd.y + wd.h));
    const combinedText = matchedWords.map((wd) => wd.text).join(" ");

    await createAndAnalyzeBox(bx0, by0, bx1 - bx0, by1 - by0, combinedText);
  } else if (w >= 10 && h >= 10) {
    await createAndAnalyzeBox(x, y, w, h, "");
  } else {
    renderOverlay();
  }
});

// Rendering Main Canvas (Inpainted Background + Uniform Auto-Fit Styled Text)
let inpaintTimer = null;

function scheduleInpaintAndRender() {
  clearTimeout(inpaintTimer);
  renderMainCanvas();
  inpaintTimer = setTimeout(refreshInpaint, 200);
}

async function refreshInpaint() {
  const page = getCurrentPage();
  if (!page) return;

  const editedBoxes = page.boxes.filter((b) => b.edited);
  editedCountBadge.textContent = `${editedBoxes.length} đã sửa`;

  if (editedBoxes.length === 0) {
    page.inpaintedImg = null;
    renderMainCanvas();
    return;
  }

  try {
    const res = await fetch("/api/inpaint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: state.sessionId,
        page_index: page.index,
        // Always erase the original text rectangle so dragging the new text doesn't erase neighbors
        boxes: editedBoxes.map((b) => {
          const er = b.eraseRect || b;
          return { id: b.id, x: er.x, y: er.y, w: er.w, h: er.h };
        }),
      }),
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      page.inpaintedImg = await loadImage(url);
      renderMainCanvas();
    }
  } catch (err) {
    console.error("Inpaint error:", err);
  }
}

function renderMainCanvas(targetCtx = mainCtx, page = getCurrentPage()) {
  if (!page || !page.origImg) return;
  const baseImg = page.inpaintedImg || page.origImg;

  targetCtx.clearRect(0, 0, page.width, page.height);
  targetCtx.drawImage(baseImg, 0, 0, page.width, page.height);

  for (const box of page.boxes) {
    if (!box.edited) continue;

    targetCtx.save();

    const weight = box.isBold ? "700" : "400";
    let effectiveSize = box.fontSize;
    targetCtx.font = `${weight} ${effectiveSize}px "${box.fontFamily}", sans-serif`;
    targetCtx.fillStyle = box.color;
    targetCtx.globalAlpha = box.opacity ?? 0.95;

    if (box.blur > 0) {
      targetCtx.filter = `blur(${box.blur}px)`;
    }

    if ("letterSpacing" in targetCtx) {
      targetCtx.letterSpacing = `${box.letterSpacing || 0}px`;
    }

    const lines = (box.text || "").split("\n");
    let maxLineW = Math.max(...lines.map((ln) => targetCtx.measureText(ln).width), 1);

    // Uniformly scale font size down (keeping aspect ratio natural) if text exceeds box/neighbor limit
    let scaleX = 1.0;
    const allowedW = box.hasRightNeighbor ? (box.maxWidth || box.w) : Math.max(box.w, maxLineW);
    if (box.autoFit && maxLineW > allowedW) {
      const ratio = allowedW / maxLineW;
      // Scale font size uniformly down to 55% minimum so long names fit naturally without looking squished
      const uniformRatio = Math.max(0.55, ratio);
      effectiveSize = Math.max(6, box.fontSize * uniformRatio);
      targetCtx.font = `${weight} ${effectiveSize}px "${box.fontFamily}", sans-serif`;
      maxLineW = Math.max(...lines.map((ln) => targetCtx.measureText(ln).width), 1);
      if (maxLineW > allowedW) {
        scaleX = Math.max(0.75, allowedW / maxLineW);
      }
    }
    const renderedW = maxLineW * scaleX;

    let startX = box.x + (box.offsetX || 0);
    if (box.align === "center") {
      startX = box.x + (box.w - renderedW) / 2 + (box.offsetX || 0);
    } else if (box.align === "right") {
      startX = box.x + (box.w - renderedW) + (box.offsetX || 0);
    }
    const startY = box.y + (box.baselineY || box.h * 0.82) + (box.offsetY || 0);

    targetCtx.translate(startX, startY);
    if (box.rotation) {
      targetCtx.rotate((box.rotation * Math.PI) / 180);
    }

    let slantDeg = box.isItalic ? (box.italicAngle || 12) : (Math.abs(box.italicAngle) >= 3 ? box.italicAngle : 0);
    if (!box.isItalic && box.italicAngle < 0 && Math.abs(box.italicAngle) <= 15) {
      slantDeg = 0;
    }

    const skewX = -Math.tan((slantDeg * Math.PI) / 180);
    if (Math.abs(skewX) > 0.001 || Math.abs(scaleX - 1.0) > 0.001) {
      targetCtx.transform(scaleX, 0, skewX, 1, 0, 0);
    }

    const lineHeight = effectiveSize * 1.18;
    lines.forEach((ln, idx) => {
      targetCtx.fillText(ln, 0, idx * lineHeight);
    });

    targetCtx.restore();
  }
}

function renderOverlay() {
  const page = getCurrentPage();
  if (!page) return;
  overlayCtx.clearRect(0, 0, page.width, page.height);

  const draggingWords = state.dragStart && !state.drawMode ? new Set(getWordsInDragRect().map((w) => w.id)) : null;

  if (state.showBoxes) {
    for (const wd of page.words) {
      const isHighlighted = draggingWords && draggingWords.has(wd.id);
      const isHovered = wd.id === state.hoveredWordId;
      if (isHighlighted || isHovered || !draggingWords) {
        overlayCtx.save();
        if (isHighlighted) {
          overlayCtx.fillStyle = "rgba(59, 130, 246, 0.28)";
          overlayCtx.strokeStyle = "#3b82f6";
          overlayCtx.lineWidth = 1.5;
          overlayCtx.fillRect(wd.x, wd.y, wd.w, wd.h);
          overlayCtx.strokeRect(wd.x, wd.y, wd.w, wd.h);
        } else if (isHovered) {
          overlayCtx.fillStyle = "rgba(245, 158, 11, 0.16)";
          overlayCtx.strokeStyle = "#f59e0b";
          overlayCtx.lineWidth = 1.5;
          overlayCtx.fillRect(wd.x, wd.y, wd.w, wd.h);
          overlayCtx.strokeRect(wd.x, wd.y, wd.w, wd.h);
        } else {
          overlayCtx.strokeStyle = "rgba(139, 92, 246, 0.22)";
          overlayCtx.lineWidth = 1;
          overlayCtx.strokeRect(wd.x, wd.y, wd.w, wd.h);
        }
        overlayCtx.restore();
      }
    }

    for (const box of page.boxes) {
      const isSelected = box.id === state.selectedBoxId;
      const isHovered = box.id === state.hoveredBoxId;

      overlayCtx.save();
      if (isSelected) {
        overlayCtx.strokeStyle = "#2563eb";
        overlayCtx.lineWidth = 2;
        overlayCtx.fillStyle = "rgba(59, 130, 246, 0.08)";
        overlayCtx.fillRect(box.x, box.y, box.w, box.h);
        overlayCtx.strokeRect(box.x, box.y, box.w, box.h);

        // Draw Left, Right & Bottom-Right (Font Size) Handles
        const r = Math.max(4.5, 5 / state.zoom);
        const handles = [
          { x: box.x, y: box.y + box.h / 2, color: "#3b82f6" },          // Left width
          { x: box.x + box.w, y: box.y + box.h / 2, color: "#3b82f6" },  // Right width
          { x: box.x + box.w, y: box.y + box.h, color: "#10b981" },      // Font size corner
        ];
        for (const h of handles) {
          overlayCtx.beginPath();
          overlayCtx.arc(h.x, h.y, r, 0, Math.PI * 2);
          overlayCtx.fillStyle = h.color;
          overlayCtx.fill();
          overlayCtx.lineWidth = 1.5;
          overlayCtx.strokeStyle = "#ffffff";
          overlayCtx.stroke();
        }
      } else {
        overlayCtx.strokeStyle = isHovered ? "#f59e0b" : box.edited ? "rgba(16, 185, 129, 0.85)" : "rgba(59, 130, 246, 0.5)";
        overlayCtx.lineWidth = isHovered ? 2 : 1.5;
        overlayCtx.strokeRect(box.x, box.y, box.w, box.h);
      }
      overlayCtx.restore();
    }
  }

  if (state.dragStart && state.dragCurrent) {
    const x = Math.min(state.dragStart.x, state.dragCurrent.x);
    const y = Math.min(state.dragStart.y, state.dragCurrent.y);
    const w = Math.abs(state.dragCurrent.x - state.dragStart.x);
    const h = Math.abs(state.dragCurrent.y - state.dragStart.y);
    if (w >= 4 || h >= 4) {
      overlayCtx.save();
      overlayCtx.strokeStyle = state.drawMode ? "#10b981" : "#38bdf8";
      overlayCtx.lineWidth = 1.5;
      overlayCtx.setLineDash([5, 4]);
      overlayCtx.strokeRect(x, y, w, h);
      overlayCtx.restore();
    }
  }
}

// Inspector Binding
function updateAlignButtons(align) {
  btnAlignLeft.classList.toggle("active", align === "left" || !align);
  btnAlignCenter.classList.toggle("active", align === "center");
  btnAlignRight.classList.toggle("active", align === "right");
}

function updateInspector() {
  const page = getCurrentPage();
  const editedCount = page ? page.boxes.filter((b) => b.edited).length : 0;
  editedCountBadge.textContent = `${editedCount} đã sửa`;

  const box = getSelectedBox();
  if (!box) {
    noSelectionState.classList.remove("hidden");
    inspectorForm.classList.add("hidden");
    return;
  }

  noSelectionState.classList.add("hidden");
  inspectorForm.classList.remove("hidden");

  txtContent.value = box.text;
  lblOriginalText.textContent = box.originalText || "(Vùng chọn mới)";
  inpColor.value = box.color;
  inpColorHex.value = box.color;
  inpFontSize.value = box.fontSize;
  selFontFamily.value = box.fontFamily;

  btnBold.classList.toggle("active", !!box.isBold);
  btnItalic.classList.toggle("active", !!box.isItalic);

  rngItalicAngle.value = box.italicAngle || 0;
  lblItalicAngle.textContent = `${box.italicAngle || 0}°`;

  rngRotation.value = box.rotation || 0;
  lblRotation.textContent = `${box.rotation || 0}°`;

  rngLetterSpacing.value = box.letterSpacing || 0;
  lblLetterSpacing.textContent = `${box.letterSpacing || 0}px`;

  rngBlur.value = box.blur ?? 0.3;
  lblBlur.textContent = `${box.blur ?? 0.3}px`;

  rngOpacity.value = box.opacity ?? 0.95;
  lblOpacity.textContent = `${Math.round((box.opacity ?? 0.95) * 100)}%`;

  updateAlignButtons(box.align || "left");
  chkAutoFit.checked = !!box.autoFit;

  inpOffsetX.value = box.offsetX || 0;
  inpOffsetY.value = box.offsetY || 0;
}

function applyBoxEdit(mutator) {
  const box = getSelectedBox();
  if (!box) return;
  mutator(box);
  box.edited = true;
  scheduleInpaintAndRender();
  renderOverlay();
}

txtContent.addEventListener("input", () => applyBoxEdit((b) => (b.text = txtContent.value)));

btnCaseUpper.addEventListener("click", () => {
  if (!getSelectedBox()) return;
  txtContent.value = (txtContent.value || "").toLocaleUpperCase("vi-VN");
  applyBoxEdit((b) => (b.text = txtContent.value));
});

btnCaseTitle.addEventListener("click", () => {
  if (!getSelectedBox()) return;
  txtContent.value = toTitleCase(txtContent.value || "");
  applyBoxEdit((b) => (b.text = txtContent.value));
});

btnCaseLower.addEventListener("click", () => {
  if (!getSelectedBox()) return;
  txtContent.value = (txtContent.value || "").toLocaleLowerCase("vi-VN");
  applyBoxEdit((b) => (b.text = txtContent.value));
});

inpColor.addEventListener("input", () => {
  inpColorHex.value = inpColor.value;
  applyBoxEdit((b) => (b.color = inpColor.value));
});

inpColorHex.addEventListener("change", () => {
  if (/^#[0-9a-fA-F]{6}$/.test(inpColorHex.value)) {
    inpColor.value = inpColorHex.value;
    applyBoxEdit((b) => (b.color = inpColorHex.value));
  }
});

inpFontSize.addEventListener("input", () => {
  const val = parseFloat(inpFontSize.value);
  if (!isNaN(val) && val > 4) applyBoxEdit((b) => (b.fontSize = val));
});

btnSizeDown.addEventListener("click", () => {
  const box = getSelectedBox();
  if (!box) return;
  const next = Math.max(6, Math.round(box.fontSize - 1));
  inpFontSize.value = next;
  applyBoxEdit((b) => (b.fontSize = next));
});

btnSizeUp.addEventListener("click", () => {
  const box = getSelectedBox();
  if (!box) return;
  const next = Math.min(200, Math.round(box.fontSize + 1));
  inpFontSize.value = next;
  applyBoxEdit((b) => (b.fontSize = next));
});

selFontFamily.addEventListener("change", () => applyBoxEdit((b) => (b.fontFamily = selFontFamily.value)));

btnBold.addEventListener("click", () => {
  applyBoxEdit((b) => {
    b.isBold = !b.isBold;
    btnBold.classList.toggle("active", b.isBold);
  });
});

btnItalic.addEventListener("click", () => {
  applyBoxEdit((b) => {
    b.isItalic = !b.isItalic;
    if (b.isItalic && Math.abs(b.italicAngle) < 2) b.italicAngle = 12;
    if (!b.isItalic) b.italicAngle = 0;
    rngItalicAngle.value = b.italicAngle;
    lblItalicAngle.textContent = `${b.italicAngle}°`;
    btnItalic.classList.toggle("active", b.isItalic);
  });
});

rngItalicAngle.addEventListener("input", () => {
  const v = parseFloat(rngItalicAngle.value);
  lblItalicAngle.textContent = `${v}°`;
  applyBoxEdit((b) => {
    b.italicAngle = v;
    b.isItalic = Math.abs(v) >= 3;
    btnItalic.classList.toggle("active", b.isItalic);
  });
});

rngRotation.addEventListener("input", () => {
  const v = parseFloat(rngRotation.value);
  lblRotation.textContent = `${v}°`;
  applyBoxEdit((b) => (b.rotation = v));
});

rngLetterSpacing.addEventListener("input", () => {
  const v = parseFloat(rngLetterSpacing.value);
  lblLetterSpacing.textContent = `${v}px`;
  applyBoxEdit((b) => (b.letterSpacing = v));
});

rngBlur.addEventListener("input", () => {
  const v = parseFloat(rngBlur.value);
  lblBlur.textContent = `${v}px`;
  applyBoxEdit((b) => (b.blur = v));
});

rngOpacity.addEventListener("input", () => {
  const v = parseFloat(rngOpacity.value);
  lblOpacity.textContent = `${Math.round(v * 100)}%`;
  applyBoxEdit((b) => (b.opacity = v));
});

btnAlignLeft.addEventListener("click", () => {
  updateAlignButtons("left");
  applyBoxEdit((b) => (b.align = "left"));
});

btnAlignCenter.addEventListener("click", () => {
  updateAlignButtons("center");
  applyBoxEdit((b) => (b.align = "center"));
});

btnAlignRight.addEventListener("click", () => {
  updateAlignButtons("right");
  applyBoxEdit((b) => (b.align = "right"));
});

chkAutoFit.addEventListener("change", () => {
  applyBoxEdit((b) => (b.autoFit = chkAutoFit.checked));
});

inpOffsetX.addEventListener("input", () => applyBoxEdit((b) => (b.offsetX = parseFloat(inpOffsetX.value) || 0)));
inpOffsetY.addEventListener("input", () => applyBoxEdit((b) => (b.offsetY = parseFloat(inpOffsetY.value) || 0)));

btnRevertBox.addEventListener("click", () => {
  const page = getCurrentPage();
  const box = getSelectedBox();
  if (!page || !box) return;
  page.boxes = page.boxes.filter((b) => b.id !== box.id);
  state.selectedBoxId = null;
  updateInspector();
  refreshInpaint();
  renderOverlay();
});

// Export PNG & PDF
btnDownloadPng.addEventListener("click", () => {
  const page = getCurrentPage();
  if (!page) return;
  const link = document.createElement("a");
  link.download = `edited_page_${page.index + 1}.png`;
  link.href = mainCanvas.toDataURL("image/png");
  link.click();
});

btnExportPdf.addEventListener("click", async () => {
  if (state.pages.length === 0) return;
  showStatus("Đang tổng hợp và xuất file PDF...", 0.4);
  try {
    const renderedPages = [];
    const offCanvas = document.createElement("canvas");
    const offCtx = offCanvas.getContext("2d");

    for (let i = 0; i < state.pages.length; i++) {
      const p = state.pages[i];
      if (!p.origImg) p.origImg = await loadImage(p.url);
      offCanvas.width = p.width;
      offCanvas.height = p.height;
      renderMainCanvas(offCtx, p);
      renderedPages.push(offCanvas.toDataURL("image/jpeg", 0.94));
      showStatus(`Đang đóng gói trang ${i + 1}/${state.pages.length}...`, 0.4 + (i / state.pages.length) * 0.5);
    }

    const res = await fetch("/api/export-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pages: renderedPages }),
    });
    if (!res.ok) throw new Error(await res.text());

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `edited_${state.filename.replace(/\.[^.]+$/, "") || "document"}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert("Lỗi xuất PDF: " + err.message);
  } finally {
    hideStatus();
  }
});
