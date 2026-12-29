import math
from typing import List, Dict, Any
import cv2
import numpy as np


def _extract_foreground_mask(roi_bgr: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    Extract foreground (text) mask from a BGR ROI by comparing pixels against
    the estimated border background color and combining with Otsu thresholding.
    Returns (fg_mask_uint8, bg_color_bgr).
    """
    h, w = roi_bgr.shape[:2]
    if h < 3 or w < 3:
        return np.zeros((h, w), dtype=np.uint8), np.array([255, 255, 255], dtype=np.uint8)

    # Estimate background color from the 1-2px border of the ROI
    border_pixels = np.concatenate([
        roi_bgr[0, :, :],
        roi_bgr[-1, :, :],
        roi_bgr[:, 0, :],
        roi_bgr[:, -1, :],
    ], axis=0)
    bg_bgr = np.median(border_pixels, axis=0).astype(np.float32)

    # If border has non-uniform background (e.g. watermark or stripe crossing behind text),
    # estimate per-pixel local background via morphological closing
    if float(np.std(border_pixels)) > 16.0 and h >= 8 and w >= 8:
        k = max(9, min(23, int(h * 0.65) | 1))
        kernel_bg = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        local_bg = cv2.morphologyEx(roi_bgr, cv2.MORPH_CLOSE, kernel_bg).astype(np.float32)
        diff = local_bg - roi_bgr.astype(np.float32)
        dist = np.sqrt(np.sum(np.clip(diff, 0, 255) ** 2, axis=2))
    else:
        diff = roi_bgr.astype(np.float32) - bg_bgr
        dist = np.sqrt(np.sum(diff ** 2, axis=2))
    dist_u8 = np.clip(dist, 0, 255).astype(np.uint8)

    # Otsu threshold on distance map (works for dark text on light bg AND colored text like red/blue)
    otsu_val, mask = cv2.threshold(dist_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    # If Otsu threshold is too low (mostly flat background noise), enforce minimum contrast
    if otsu_val < 18:
        _, mask = cv2.threshold(dist_u8, 22, 255, cv2.THRESH_BINARY)

    # Clean tiny 1px speckles if ROI is large enough
    if h >= 10 and w >= 10:
        kernel = np.ones((2, 2), np.uint8)
        opened = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel, iterations=1)
        if cv2.countNonZero(opened) > 0:
            mask = opened

    return mask, bg_bgr.astype(np.uint8)


def analyze_text_region(img_bgr: np.ndarray, x: int, y: int, w: int, h: int) -> Dict[str, Any]:
    """
    Analyze visual typography properties of a text bounding box:
    color, fontSize, isBold, fontWeight, italicAngle, isItalic, rotation, fontFamily, bgColor.
    """
    img_h, img_w = img_bgr.shape[:2]
    x0 = max(0, int(x))
    y0 = max(0, int(y))
    x1 = min(img_w, int(x + w))
    y1 = min(img_h, int(y + h))

    if x1 <= x0 + 1 or y1 <= y0 + 1:
        return {
            "color": "#111111",
            "bgColor": "#ffffff",
            "fontSize": max(12, int(h * 0.85)),
            "isBold": False,
            "fontWeight": 400,
            "isItalic": False,
            "italicAngle": 0.0,
            "rotation": 0.0,
            "fontFamily": "Times New Roman",
        }

    roi = img_bgr[y0:y1, x0:x1]
    fg_mask, bg_bgr = _extract_foreground_mask(roi)
    fg_count = cv2.countNonZero(fg_mask)

    bg_hex = "#{:02x}{:02x}{:02x}".format(int(bg_bgr[2]), int(bg_bgr[1]), int(bg_bgr[0]))

    if fg_count < 5:
        return {
            "color": "#111111",
            "bgColor": bg_hex,
            "fontSize": max(12, round(h * 0.85)),
            "isBold": False,
            "fontWeight": 400,
            "isItalic": False,
            "italicAngle": 0.0,
            "rotation": 0.0,
            "fontFamily": "Times New Roman",
        }

    # 1. Color: sample the deepest/purest ink pixels (furthest from background color)
    # to avoid anti-aliased edge pixels washing out red/blue/dark ink colors.
    diff_fg = roi.astype(np.float32) - bg_bgr.astype(np.float32)
    dist_map_color = np.sqrt(np.sum(diff_fg ** 2, axis=2))
    fg_color_dists = dist_map_color[fg_mask > 0]
    thresh_65 = np.percentile(fg_color_dists, 65)
    pure_ink_mask = (fg_mask > 0) & (dist_map_color >= thresh_65)
    sample_pixels = roi[pure_ink_mask] if np.any(pure_ink_mask) else roi[fg_mask > 0]
    median_bgr = np.median(sample_pixels, axis=0).astype(int)
    color_hex = "#{:02x}{:02x}{:02x}".format(int(median_bgr[2]), int(median_bgr[1]), int(median_bgr[0]))

    # 2. True Baseline & Core Body Height (immune to descenders g/y/p/q and underdots)
    row_sums = np.sum(fg_mask > 0, axis=1)
    max_row = int(np.max(row_sums)) if len(row_sums) > 0 else 0
    active_rows = np.where(row_sums > 0)[0]

    # Dense body band (x-height for lowercase, full cap-height for uppercase): >= 35% of peak row density.
    # Descenders (g, y, p, q) and underdots drop sharply below 25% right under the baseline.
    dense_rows = np.where(row_sums >= max(3, max_row * 0.35))[0]
    if len(dense_rows) >= 3:
        splits_d = np.where(np.diff(dense_rows) > 2)[0] + 1
        main_dense = max(np.split(dense_rows, splits_d), key=len)
        dense_top = int(main_dense[0])
        dense_bottom = int(main_dense[-1])
        baseline_y = float(dense_bottom + 1)

        # Walk upward from dense_top through contiguous ascender rows (>= 1px connected)
        body_top = dense_top
        for r in range(dense_top - 1, -1, -1):
            if row_sums[r] >= 1:
                body_top = r
            else:
                break

        x_height = dense_bottom - dense_top + 1
        body_h = dense_bottom - body_top + 1
        # If segment has NO ascenders/capitals (only lowercase like 'xã', 'năm', 'mới'),
        # body_h stays close to x_height; scale by ~0.48 instead of ~0.72!
        if body_h / max(x_height, 1) >= 1.26:
            font_size = max(8, round(body_h / 0.72))
        else:
            font_size = max(8, round(x_height / 0.48))
    elif len(active_rows) > 0:
        body_h = int(active_rows[-1] - active_rows[0] + 1)
        baseline_y = float(active_rows[-1] + 1)
        font_size = max(8, round(body_h / 0.72))
    else:
        body_h = h
        baseline_y = float(h * 0.82)
        font_size = max(8, round(body_h / 0.72))

    actual_h = body_h

    # 3. Boldness & Serif/Sans-serif via Sub-pixel Stroke Width & Scaled Horizontal Erosion
    contours, _ = cv2.findContours(fg_mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    perim = sum(cv2.arcLength(c, True) for c in contours)
    sub_stroke = (2.0 * fg_count / perim) if perim > 0 else 1.5
    stroke_ratio = sub_stroke / max(font_size, 1)

    is_bold = stroke_ratio >= 0.125
    font_weight = 700 if is_bold else 400

    # Scaled horizontal erosion (e.g. 1x4 at ~22px) separates thin-horizontal Serif (Times New Roman)
    # from uniform-stroke Sans-serif (Arial) reliably even on 2-letter words
    k_erode = max(3, round(font_size * 0.18))
    h_surv_k = cv2.countNonZero(cv2.erode(fg_mask, np.ones((1, k_erode), np.uint8))) / max(fg_count, 1)
    if is_bold:
        font_family = "Times New Roman" if h_surv_k < 0.21 else "Arial"
    else:
        font_family = "Times New Roman" if h_surv_k < 0.185 else "Arial"

    # 4. Italic / Slant Angle using central moments of medium/tall connected components
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(fg_mask, connectivity=8)
    slant_angles = []
    min_comp_h = max(6, actual_h * 0.35)
    for lbl in range(1, num_labels):
        cw = stats[lbl, cv2.CC_STAT_WIDTH]
        ch = stats[lbl, cv2.CC_STAT_HEIGHT]
        area = stats[lbl, cv2.CC_STAT_AREA]
        if ch >= min_comp_h and cw >= 2 and area >= 8:
            comp_mask = (labels == lbl).astype(np.uint8)
            m = cv2.moments(comp_mask)
            if m["mu02"] > 1e-3:
                # Negative mu11/mu02 corresponds to top leaning right (standard italic)
                shear = -m["mu11"] / m["mu02"]
                angle_deg = math.degrees(math.atan(shear))
                if -30.0 <= angle_deg <= 30.0:
                    slant_angles.append(angle_deg)

    if len(slant_angles) > 0:
        italic_angle = float(np.median(slant_angles))
    else:
        italic_angle = 0.0

    # Positive italic_angle >= 6 deg indicates italic leaning right.
    # Ignore negative angles caused by asymmetric letters like V, A, L on upright text.
    is_italic = italic_angle >= 6.0
    if not is_italic:
        italic_angle = 0.0

    # 5. Line Rotation (Skew) from component centroids linear regression
    centroids_x = []
    centroids_y = []
    for lbl in range(1, num_labels):
        ch = stats[lbl, cv2.CC_STAT_HEIGHT]
        if ch >= min_comp_h * 0.6:
            cx = stats[lbl, cv2.CC_STAT_LEFT] + stats[lbl, cv2.CC_STAT_WIDTH] / 2.0
            cy = stats[lbl, cv2.CC_STAT_TOP] + stats[lbl, cv2.CC_STAT_HEIGHT] / 2.0
            centroids_x.append(cx)
            centroids_y.append(cy)

    rotation = 0.0
    # Only estimate line skew on sufficiently wide spans (>= 6x body_h) so tall/short letters
    # in 1-2 words (e.g. "thôn Đại") don't create fake 1-2° rotation.
    if len(centroids_x) >= 5 and (max(centroids_x) - min(centroids_x)) > max(140, actual_h * 6.0):
        slope, _ = np.polyfit(centroids_x, centroids_y, 1)
        rot_deg = math.degrees(math.atan(slope))
        if 1.5 <= abs(rot_deg) <= 15.0:
            rotation = round(rot_deg, 2)

    return {
        "color": color_hex,
        "bgColor": bg_hex,
        "fontSize": int(font_size),
        "baselineY": round(baseline_y, 1),
        "isBold": bool(is_bold),
        "fontWeight": int(font_weight),
        "isItalic": bool(is_italic),
        "italicAngle": round(italic_angle, 1),
        "rotation": rotation,
        "fontFamily": font_family,
        "strokeRatio": round(stroke_ratio, 3),
    }


def inpaint_regions(img_bgr: np.ndarray, regions: List[Dict[str, Any]]) -> np.ndarray:
    """
    Erase original text inside the given bounding boxes without touching diacritics
    or strokes of adjacent lines/words:
    - Do not expand vertically beyond the target bounding box.
    - Drop small connected components touching top/bottom edges that do not overlap
      the central vertical band (e.g. a dot/underdot from the line above).
    - Use tight 1px dilation and radius-3 Telea inpainting.
    """
    img_h, img_w = img_bgr.shape[:2]
    full_mask = np.zeros((img_h, img_w), dtype=np.uint8)
    dilate_kernel = np.ones((3, 3), np.uint8)

    for reg in regions:
        rx = int(round(reg.get("x", 0)))
        ry = int(round(reg.get("y", 0)))
        rw = int(round(reg.get("w", 0)))
        rh = int(round(reg.get("h", 0)))

        # Keep vertical bounds strict so adjacent lines' dots/accents aren't captured
        x0 = max(0, rx - 1)
        y0 = max(0, ry)
        x1 = min(img_w, rx + rw + 1)
        y1 = min(img_h, ry + rh)
        if x1 <= x0 or y1 <= y0:
            continue

        roi = img_bgr[y0:y1, x0:x1]
        roi_h, roi_w = roi.shape[:2]

        # Estimate background (local closing if non-uniform, border median otherwise)
        border_pixels = np.concatenate([
            roi[0, :, :],
            roi[-1, :, :],
            roi[:, 0, :],
            roi[:, -1, :],
        ], axis=0)
        if float(np.std(border_pixels)) > 16.0 and roi_h >= 8 and roi_w >= 8:
            k = max(9, min(23, int(roi_h * 0.65) | 1))
            kernel_bg = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
            local_bg = cv2.morphologyEx(roi, cv2.MORPH_CLOSE, kernel_bg).astype(np.float32)
            diff = np.clip(local_bg - roi.astype(np.float32), 0, 255)
        else:
            bg_bgr = np.median(border_pixels, axis=0).astype(np.float32)
            diff = roi.astype(np.float32) - bg_bgr

        dist = np.sqrt(np.sum(diff ** 2, axis=2))
        erase_mask = (dist >= 18.0).astype(np.uint8) * 255

        # Protect foreign diacritics/strokes intruding at top/bottom edge (e.g. underdot of 'dụng' above)
        num_lbl, labels, stats, _ = cv2.connectedComponentsWithStats(erase_mask, connectivity=8)
        mid_top = max(2, int(roi_h * 0.22))
        mid_bot = min(roi_h - 2, int(roi_h * 0.78))
        cleaned_mask = np.zeros_like(erase_mask)
        for lbl in range(1, num_lbl):
            ct = stats[lbl, cv2.CC_STAT_TOP]
            cw = stats[lbl, cv2.CC_STAT_WIDTH]
            ch = stats[lbl, cv2.CC_STAT_HEIGHT]
            cb = ct + ch - 1
            # Only protect small stray marks/underdots intruding at top/bottom edge (<= 5px tall)
            touches_top_only = (ct == 0 and cb < mid_top and ch <= 5 and cw <= 6)
            touches_bot_only = (cb >= roi_h - 1 and ct > mid_bot and ch <= 5 and cw <= 6)
            if touches_top_only or touches_bot_only:
                continue
            cleaned_mask[labels == lbl] = 255

        # Tight 1px dilation restricted inside ROI so it never bleeds into neighbor lines
        fg_dilated = cv2.dilate(cleaned_mask, dilate_kernel, iterations=1)
        full_mask[y0:y1, x0:x1] = np.maximum(full_mask[y0:y1, x0:x1], fg_dilated)

    if cv2.countNonZero(full_mask) == 0:
        return img_bgr.copy()

    return cv2.inpaint(img_bgr, full_mask, 3, cv2.INPAINT_TELEA)


def prepare_image_for_ocr(img_bgr: np.ndarray) -> np.ndarray:
    """
    Remove colored backgrounds (e.g. yellow highlights/stamps), security stripes,
    shading, and faint watermarks behind text using luminance-based local background
    subtraction + Otsu soft gating so Tesseract OCR reads text cleanly everywhere.
    """
    h, w = img_bgr.shape[:2]

    # Luminance channel resists yellow/cyan watermarks (which only drop Blue/Red individually)
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)

    # Kernel larger than text stroke width (~21-35px) estimates local background cleanly
    k_size = max(19, int(min(h, w) * 0.022) | 1)
    k_size = min(k_size, 37)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_size, k_size))

    bg_gray = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, kernel)
    drop_l = np.clip(bg_gray.astype(np.int16) - gray.astype(np.int16), 0, 255).astype(np.float32)

    # Also add a mild Red/Green drop term (ignoring Blue drop caused by yellow!) to boost red/blue ink
    bg_bgr = cv2.morphologyEx(img_bgr, cv2.MORPH_CLOSE, kernel)
    diff_bgr = np.clip(bg_bgr.astype(np.int16) - img_bgr.astype(np.int16), 0, 255).astype(np.float32)
    rg_drop = np.maximum(diff_bgr[:, :, 1], diff_bgr[:, :, 2])  # Green or Red drop

    strength = np.clip(0.75 * drop_l + 0.25 * rg_drop, 0, 255).astype(np.uint8)

    # Use Otsu on non-trivial pixels to separate real text from faint watermarks/stripes
    nonzero = strength[strength > 10]
    if len(nonzero) > 100:
        otsu_val, _ = cv2.threshold(nonzero, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        floor_thresh = max(38.0, float(otsu_val) * 0.65)
    else:
        floor_thresh = 38.0

    p_high = float(np.percentile(strength[strength > floor_thresh], 92)) if np.any(strength > floor_thresh) else 150.0
    scale = 255.0 / max(p_high - floor_thresh, 40.0)
    boosted = np.clip((strength.astype(np.float32) - floor_thresh) * scale, 0, 255).astype(np.uint8)

    # Invert so real text is crisp dark ink on pure white (255)
    ocr_gray = 255 - boosted

    # Gentle sharpening to preserve Vietnamese diacritics
    blur = cv2.GaussianBlur(ocr_gray, (0, 0), 0.9)
    sharp = cv2.addWeighted(ocr_gray, 1.3, blur, -0.3, 0)
    return sharp
