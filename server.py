import base64
import io
import shutil
import uuid
from pathlib import Path
from typing import List, Dict, Any, Union

import cv2
import fitz  # PyMuPDF
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

from analyzer import analyze_text_region, inpaint_regions, prepare_image_for_ocr
from ai_assistant import parse_ai_command, find_matching_spans

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "sessions"
STATIC_DIR = BASE_DIR / "static"
DATA_DIR.mkdir(parents=True, exist_ok=True)
STATIC_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="ScanText Studio API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class BoxItem(BaseModel):
    id: str
    x: float
    y: float
    w: float
    h: float
    text: str = ""


class AnalyzeRequest(BaseModel):
    session_id: str
    page_index: Union[int, str]
    boxes: List[BoxItem]


class InpaintRequest(BaseModel):
    session_id: str
    page_index: Union[int, str]
    boxes: List[BoxItem]


class ExportPdfRequest(BaseModel):
    pages: List[str]  # List of base64 data URLs (image/png or image/jpeg)


class AiCommandRequest(BaseModel):
    session_id: str
    page_index: Union[int, str]
    command: str
    words: List[BoxItem]


def _safe_id(val: Union[int, str]) -> str:
    return "".join(c for c in str(val) if c.isalnum() or c in "-_")


def _get_page_path(session_id: str, page_id: Union[int, str]) -> Path:
    safe_sid = _safe_id(session_id)
    safe_pid = _safe_id(page_id)
    path = DATA_DIR / safe_sid / f"page_{safe_pid}.png"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Page not found")
    return path


def _save_uploaded_bytes_as_pages(session_dir: Path, session_id: str, raw_bytes: bytes, filename: str) -> List[Dict[str, Any]]:
    pages_info: List[Dict[str, Any]] = []
    fname_lower = (filename or "document.png").lower()

    if fname_lower.endswith(".pdf"):
        doc = fitz.open(stream=raw_bytes, filetype="pdf")
        for page in doc:
            rect = page.rect
            max_dim = max(rect.width, rect.height, 1)
            zoom = min(2.5, 2200.0 / max_dim)
            mat = fitz.Matrix(zoom, zoom)
            pix = page.get_pixmap(matrix=mat, alpha=False)
            pid = uuid.uuid4().hex[:8]
            out_path = session_dir / f"page_{pid}.png"
            pix.save(str(out_path))
            pages_info.append({
                "index": pid,
                "width": pix.width,
                "height": pix.height,
                "url": f"/api/page/{session_id}/{pid}",
            })
        doc.close()
    else:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        max_dim = max(img.width, img.height)
        if max_dim > 2600:
            scale = 2600.0 / max_dim
            img = img.resize((int(img.width * scale), int(img.height * scale)), Image.Resampling.LANCZOS)
        pid = uuid.uuid4().hex[:8]
        out_path = session_dir / f"page_{pid}.png"
        img.save(str(out_path), format="PNG")
        pages_info.append({
            "index": pid,
            "width": img.width,
            "height": img.height,
            "url": f"/api/page/{session_id}/{pid}",
        })

    return pages_info


@app.post("/api/upload")
async def upload_document(file: UploadFile = File(...)):
    session_id = str(uuid.uuid4())[:12]
    session_dir = DATA_DIR / session_id
    session_dir.mkdir(parents=True, exist_ok=True)

    raw_bytes = await file.read()
    try:
        pages_info = _save_uploaded_bytes_as_pages(session_dir, session_id, raw_bytes, file.filename or "document.png")
    except Exception as e:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Cannot process file: {e}")

    return {
        "session_id": session_id,
        "filename": file.filename,
        "page_count": len(pages_info),
        "pages": pages_info,
    }


@app.post("/api/add-pages/{session_id}")
async def add_pages(session_id: str, file: UploadFile = File(...)):
    safe_sid = _safe_id(session_id) or str(uuid.uuid4())[:12]
    session_dir = DATA_DIR / safe_sid
    session_dir.mkdir(parents=True, exist_ok=True)

    raw_bytes = await file.read()
    try:
        pages_info = _save_uploaded_bytes_as_pages(session_dir, safe_sid, raw_bytes, file.filename or "pasted.png")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Cannot add page: {e}")

    return {
        "session_id": safe_sid,
        "pages": pages_info,
    }


@app.post("/api/duplicate-page/{session_id}/{page_id}")
async def duplicate_page(session_id: str, page_id: str):
    src_path = _get_page_path(session_id, page_id)
    safe_sid = _safe_id(session_id)
    new_pid = uuid.uuid4().hex[:8]
    dst_path = DATA_DIR / safe_sid / f"page_{new_pid}.png"
    shutil.copy2(src_path, dst_path)
    img = Image.open(dst_path)
    w, h = img.size
    img.close()
    return {
        "index": new_pid,
        "width": w,
        "height": h,
        "url": f"/api/page/{safe_sid}/{new_pid}",
    }


@app.get("/api/page/{session_id}/{page_index}")
async def get_page_image(session_id: str, page_index: str):
    path = _get_page_path(session_id, page_index)
    return FileResponse(str(path), media_type="image/png")


@app.get("/api/page-ocr/{session_id}/{page_index}")
async def get_page_ocr_image(session_id: str, page_index: str):
    """Return a background-normalized high-contrast grayscale image optimized for OCR."""
    path = _get_page_path(session_id, page_index)
    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=500, detail="Failed to read page image")
    ocr_gray = prepare_image_for_ocr(img_bgr)
    _, buf = cv2.imencode(".png", ocr_gray)
    return Response(content=buf.tobytes(), media_type="image/png")


@app.post("/api/analyze-styles")
async def analyze_styles(req: AnalyzeRequest):
    path = _get_page_path(req.session_id, req.page_index)
    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=500, detail="Failed to read page image")

    results = {}
    for box in req.boxes:
        style = analyze_text_region(img_bgr, int(box.x), int(box.y), int(box.w), int(box.h))
        results[box.id] = style

    return {"styles": results}


@app.post("/api/inpaint")
async def inpaint_page(req: InpaintRequest):
    path = _get_page_path(req.session_id, req.page_index)
    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=500, detail="Failed to read page image")

    regions = [{"x": b.x, "y": b.y, "w": b.w, "h": b.h} for b in req.boxes]
    cleaned = inpaint_regions(img_bgr, regions)
    _, buf = cv2.imencode(".png", cleaned)
    return Response(content=buf.tobytes(), media_type="image/png")


@app.post("/api/export-pdf")
async def export_pdf(req: ExportPdfRequest):
    if not req.pages:
        raise HTTPException(status_code=400, detail="No pages provided")

    doc = fitz.open()
    for data_url in req.pages:
        if "," in data_url:
            _, b64 = data_url.split(",", 1)
        else:
            b64 = data_url
        img_bytes = base64.b64decode(b64)
        pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
        w, h = pil_img.size
        buf = io.BytesIO()
        pil_img.save(buf, format="JPEG", quality=92)
        page = doc.new_page(width=w, height=h)
        page.insert_image(fitz.Rect(0, 0, w, h), stream=buf.getvalue())

    pdf_bytes = doc.tobytes()
    doc.close()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": "attachment; filename=edited_document.pdf"},
    )


@app.post("/api/ai-command")
async def ai_command(req: AiCommandRequest):
    path = _get_page_path(req.session_id, req.page_index)
    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=500, detail="Failed to read page image")

    img_h, img_w = img_bgr.shape[:2]
    parsed = parse_ai_command(req.command)
    find_text = parsed["findText"]
    if not find_text:
        raise HTTPException(status_code=400, detail="Không hiểu đoạn chữ cần tìm. Ví dụ: Tìm 'A' sửa thành 'B' in đậm")

    words_dicts = [{"id": w.id, "x": w.x, "y": w.y, "w": w.w, "h": w.h, "text": w.text} for w in req.words]
    matches = find_matching_spans(words_dicts, find_text, page_width=img_w)

    directives = parsed["directives"]
    replace_text = parsed["replaceText"]

    enriched_matches = []
    for m in matches:
        style = analyze_text_region(img_bgr, int(m["x"]), int(m["y"]), int(m["w"]), int(m["h"]))
        new_text = replace_text if replace_text else m["matchedText"]

        if directives["textCase"] == "upper":
            new_text = new_text.upper()
        elif directives["textCase"] == "lower":
            new_text = new_text.lower()
        elif directives["textCase"] == "title":
            new_text = new_text.title()

        if directives["setBold"] is not None:
            style["isBold"] = directives["setBold"]
            style["fontWeight"] = 700 if directives["setBold"] else 400
        if directives["setItalic"] is not None:
            style["isItalic"] = directives["setItalic"]
            style["italicAngle"] = 12.0 if directives["setItalic"] else 0.0
        if directives["setColor"] is not None:
            style["color"] = directives["setColor"]

        align = directives["align"] or m["recommendedAlign"]

        enriched_matches.append({
            **m,
            "style": style,
            "newText": new_text,
            "align": align,
            "autoFit": directives["autoFit"],
        })

    return {
        "parsed": parsed,
        "matches": enriched_matches,
    }


app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8765)
