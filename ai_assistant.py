import re
import unicodedata
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Tuple


COLOR_KEYWORDS = {
    "màu đỏ": "#c81e1e",
    "chữ đỏ": "#c81e1e",
    "đỏ": "#c81e1e",
    "màu xanh dương": "#143cc8",
    "màu xanh nước biển": "#143cc8",
    "màu xanh": "#143cc8",
    "chữ xanh": "#143cc8",
    "màu xanh lá": "#15803d",
    "màu đen": "#191919",
    "chữ đen": "#191919",
    "màu tím": "#6d28d9",
}


def strip_accents(text: str) -> str:
    """Remove Vietnamese diacritics and normalize đ/Đ for accent-insensitive matching."""
    text = text.replace("đ", "d").replace("Đ", "D")
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def normalize_token(text: str) -> str:
    return re.sub(r"[^\w\d]+", "", strip_accents(text).lower())


def parse_ai_command(command: str) -> Dict[str, Any]:
    """
    Parse a Vietnamese natural-language find-and-replace command with optional styling instructions.
    Examples:
      - "Tìm 'MÁY KHOAN CỌC' sửa thành 'MÁY ÉP CỌC' in đậm viết hoa"
      - "Đổi 14/01/2026 thành 20/02/2026 màu đỏ"
      - "Sửa đoạn Khoan cọc thành Ép cọc in nghiêng căn giữa"
    """
    raw = (command or "").strip()
    lower = raw.lower()

    # Extract styling directives
    directives: Dict[str, Any] = {
        "setBold": None,
        "setItalic": None,
        "textCase": None,  # "upper" | "lower" | "title"
        "setColor": None,
        "align": None,     # "left" | "center" | "right"
        "autoFit": False,  # Keep original fontSize by default unless user enables auto-fit
        "replaceAll": any(k in lower for k in ["tất cả", "toàn bộ", "mọi chỗ"]),
    }

    if re.search(r"\b(không\s+đậm|hết\s+đậm|bỏ\s+đậm|chữ\s+thường)\b", lower):
        directives["setBold"] = False
    elif re.search(r"\b(in\s+đậm|tô\s+đậm|đậm)\b", lower):
        directives["setBold"] = True

    if re.search(r"\b(không\s+nghiêng|bỏ\s+nghiêng|chữ\s+thẳng)\b", lower):
        directives["setItalic"] = False
    elif re.search(r"\b(in\s+nghiêng|nghiêng)\b", lower):
        directives["setItalic"] = True

    if re.search(r"\b(viết\s+hoa|in\s+hoa|chữ\s+hoa)\b", lower):
        directives["textCase"] = "upper"
    elif re.search(r"\b(viết\s+thường|chữ\s+thường)\b", lower):
        directives["textCase"] = "lower"
    elif re.search(r"\b(hoa\s+đầu\s+từ|viết\s+hoa\s+chữ\s+cái\s+đầu)\b", lower):
        directives["textCase"] = "title"

    if re.search(r"\bcăn\s+giữa\b", lower):
        directives["align"] = "center"
    elif re.search(r"\bcăn\s+phải\b", lower):
        directives["align"] = "right"
    elif re.search(r"\bcăn\s+trái\b", lower):
        directives["align"] = "left"

    hex_match = re.search(r"#[0-9a-fA-F]{6}", raw)
    if hex_match:
        directives["setColor"] = hex_match.group(0).lower()
    else:
        for kw, hx in COLOR_KEYWORDS.items():
            if kw in lower:
                directives["setColor"] = hx
                break

    # Strip trailing style clauses before extracting find/replace strings
    # 1) Prefer quoted segments: '...' or "..."
    quoted = re.findall(r"['\"“”‘’]([^'\"“”‘’]+)['\"“”‘’]", raw)
    find_text = ""
    replace_text = ""

    if len(quoted) >= 2:
        find_text = quoted[0].strip()
        replace_text = quoted[1].strip()
    elif len(quoted) == 1:
        find_text = quoted[0].strip()
        # Check if there is "thành <rest>" or "bằng <rest>" after the quote
        after_q = raw.split(quoted[0], 1)[1]
        m_rep = re.search(r"(?:sửa\s+thành|đổi\s+thành|thay\s+thành|thay\s+bằng|thành|->|=)\s+(.+)$", after_q, re.IGNORECASE)
        if m_rep:
            replace_text = _clean_trailing_directives(m_rep.group(1))
    else:
        # Unquoted patterns: "tìm X sửa thành Y", "đổi X thành Y", "thay X bằng Y", "sửa X thành Y"
        cleaned = re.sub(
            r"^(?:hãy\s+|giúp\s+tôi\s+|tìm\s+đoạn\s+có\s+chữ\s+|tìm\s+đoạn\s+|tìm\s+chữ\s+|tìm\s+|sửa\s+đoạn\s+|sửa\s+chữ\s+|sửa\s+|đổi\s+chữ\s+|đổi\s+|thay\s+chữ\s+|thay\s+)",
            "",
            raw,
            flags=re.IGNORECASE,
        ).strip()

        parts = re.split(
            r"\s+(?:rồi\s+)?(?:sửa\s+thành|đổi\s+thành|thay\s+thành|thay\s+bằng|thành|sang|->)\s+",
            cleaned,
            maxsplit=1,
            flags=re.IGNORECASE,
        )
        if len(parts) == 2:
            find_text = parts[0].strip()
            replace_text = _clean_trailing_directives(parts[1])
        else:
            find_text = _clean_trailing_directives(cleaned)

    return {
        "findText": find_text,
        "replaceText": replace_text,
        "directives": directives,
    }


def _clean_trailing_directives(text: str) -> str:
    """Remove trailing formatting phrases from an unquoted replacement string."""
    patterns = [
        r"(?:,|\s)+(?:và\s+)?(?:in\s+đậm|không\s+đậm|bỏ\s+đậm|in\s+nghiêng|không\s+nghiêng|viết\s+hoa|in\s+hoa|viết\s+thường|căn\s+giữa|căn\s+trái|căn\s+phải|màu\s+đỏ|màu\s+xanh(?:\s+dương|\s+lá)?|màu\s+đen|màu\s+tím|#[0-9a-fA-F]{6}|tất\s+cả).*$",
    ]
    res = text.strip()
    for pat in patterns:
        res = re.sub(pat, "", res, flags=re.IGNORECASE).strip()
    return res.strip(" ,.;'\"")


def _group_words_into_lines(words: List[Dict[str, Any]]) -> List[List[Dict[str, Any]]]:
    """Group OCR word boxes into visual horizontal lines sorted top-to-bottom, left-to-right."""
    if not words:
        return []
    sorted_w = sorted(words, key=lambda w: (w["y"] + w["h"] * 0.5, w["x"]))
    lines: List[List[Dict[str, Any]]] = []
    for wd in sorted_w:
        cy = wd["y"] + wd["h"] * 0.5
        placed = False
        for line in lines:
            ref_cy = sum(item["y"] + item["h"] * 0.5 for item in line) / len(line)
            ref_h = sum(item["h"] for item in line) / len(line)
            if abs(cy - ref_cy) <= max(10.0, ref_h * 0.6):
                line.append(wd)
                placed = True
                break
        if not placed:
            lines.append([wd])

    for line in lines:
        line.sort(key=lambda w: w["x"])
    lines.sort(key=lambda ln: sum(w["y"] for w in ln) / len(ln))
    return lines


def find_matching_spans(
    words: List[Dict[str, Any]],
    query: str,
    page_width: int = 1600,
    max_results: int = 10,
) -> List[Dict[str, Any]]:
    """
    Find contiguous word spans on each visual line that best match `query`
    (accent-insensitive, tolerating OCR typos), plus neighbor spacing metadata
    for precise alignment and auto-fitting.
    """
    q_clean = query.strip()
    if not q_clean or not words:
        return []

    q_no_acc = strip_accents(q_clean).lower()
    q_tokens = [normalize_token(t) for t in q_clean.split() if normalize_token(t)]
    n_q = max(1, len(q_tokens))

    lines = _group_words_into_lines(words)
    candidates: List[Dict[str, Any]] = []

    for line in lines:
        m = len(line)
        for i in range(m):
            # Try window sizes around n_q (handle merged/split OCR tokens)
            min_len = max(1, n_q - 1)
            max_len = min(m - i, n_q + 2)
            for span_len in range(min_len, max_len + 1):
                span = line[i : i + span_len]
                # Check if there's an unreasonable column gap inside the span
                has_huge_gap = False
                avg_h = sum(w["h"] for w in span) / len(span)
                for k in range(len(span) - 1):
                    gap = span[k + 1]["x"] - (span[k]["x"] + span[k]["w"])
                    if gap > avg_h * 3.5:
                        has_huge_gap = True
                        break
                if has_huge_gap:
                    continue

                span_text = " ".join(w["text"] for w in span)
                span_no_acc = strip_accents(span_text).lower()

                # Compute similarity score
                if span_text.lower() == q_clean.lower():
                    score = 1.0
                elif span_no_acc == q_no_acc:
                    score = 0.96
                else:
                    # Also compare normalized alphanumeric forms
                    norm_span = " ".join(normalize_token(w["text"]) for w in span)
                    norm_q = " ".join(q_tokens)
                    if norm_span == norm_q and norm_q:
                        score = 0.94
                    elif len(q_no_acc) >= 3 and q_no_acc in span_no_acc and span_len == n_q:
                        score = 0.86
                    else:
                        score = SequenceMatcher(None, norm_span, norm_q).ratio()

                if score >= 0.72:
                    x0 = min(w["x"] for w in span)
                    x1 = max(w["x"] + w["w"] for w in span)
                    # Guard vertical bounds against an OCR token accidentally stretching into adjacent lines
                    line_ys = sorted(item["y"] for item in line)
                    line_hs = sorted(item["h"] for item in line)
                    med_y = line_ys[len(line_ys) // 2]
                    med_h = line_hs[len(line_hs) // 2]
                    raw_y0 = min(w["y"] for w in span)
                    raw_y1 = max(w["y"] + w["h"] for w in span)
                    y0 = max(raw_y0, med_y - med_h * 0.35)
                    y1 = min(raw_y1, med_y + med_h * 1.35)
                    if y1 <= y0 + 4:
                        y0, y1 = raw_y0, raw_y1

                    # Check left/right neighbors on the same visual line for smart alignment
                    left_neighbor = line[i - 1] if i > 0 else None
                    right_neighbor = line[i + span_len] if (i + span_len) < m else None

                    has_left = (
                        left_neighbor is not None
                        and (x0 - (left_neighbor["x"] + left_neighbor["w"])) < avg_h * 4.0
                    )
                    has_right = (
                        right_neighbor is not None
                        and (right_neighbor["x"] - x1) < avg_h * 4.0
                    )

                    # Maximum safe width before hitting right neighbor or page edge
                    if right_neighbor is not None:
                        max_width = max(x1 - x0, right_neighbor["x"] - x0 - max(4.0, avg_h * 0.25))
                    else:
                        max_width = max(x1 - x0, page_width - x0 - 20.0)

                    # Keep left-aligned by default so replacement text starts naturally where original text started
                    default_align = "left"

                    candidates.append({
                        "x": x0,
                        "y": y0,
                        "w": x1 - x0,
                        "h": y1 - y0,
                        "matchedText": span_text,
                        "score": round(score, 3),
                        "hasLeftNeighbor": has_left,
                        "hasRightNeighbor": has_right,
                        "maxWidth": round(max_width, 1),
                        "recommendedAlign": default_align,
                        "wordIds": [w.get("id") for w in span],
                    })

    # Deduplicate overlapping spans, keeping highest score (and closest length on ties)
    candidates.sort(key=lambda c: (-c["score"], abs(len(c["matchedText"]) - len(q_clean))))
    selected: List[Dict[str, Any]] = []
    for cand in candidates:
        cand_ids = set(cand["wordIds"])
        if any(cand_ids & set(sel["wordIds"]) for sel in selected):
            continue
        selected.append(cand)
        if len(selected) >= max_results:
            break

    # Sort final results in reading order
    selected.sort(key=lambda c: (c["y"], c["x"]))
    return selected
