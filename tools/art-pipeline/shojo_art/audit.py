"""Source-image audit: is this artwork ready for layer decomposition?

Automates the checks that can be measured (resolution, transparency, background
type, figure cropped by the frame, recommended upscale). Things that need a human
eye — hair crossing an eye, missing open-mouth art — are listed in the docs.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def _background_mask(img: np.ndarray, max_chroma: float = 14.0, min_value: float = 150.0) -> np.ndarray:
    """Background = near-neutral, bright pixels connected to the image border.

    Works for gradients/vignettes behind clean anime art: pale areas enclosed by line art
    (wing membranes, highlights) are not connected to the border, so they stay foreground.
    """
    from scipy import ndimage

    chroma = img.max(2) - img.min(2)
    candidate = (chroma <= max_chroma) & (img.mean(2) >= min_value)
    labels, _ = ndimage.label(candidate)
    border_labels = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    bg = np.isin(labels, border_labels[border_labels > 0])
    # Close pinholes inside the background (JPEG noise) without eating thin line art.
    # Pad with background first: scipy treats outside pixels as foreground during erosion.
    pad = 4
    padded = np.pad(bg, pad, constant_values=True)
    cleaned = ndimage.binary_opening(ndimage.binary_closing(padded, iterations=2), iterations=1)
    return cleaned[pad:-pad, pad:-pad]


def audit(path: Path, target_height: int = 4096) -> dict:
    pil = Image.open(path)
    has_alpha = pil.mode in ("RGBA", "LA") or "transparency" in pil.info
    rgba = np.asarray(pil.convert("RGBA")).astype(np.float32)
    img = rgba[..., :3]
    h, w, _ = img.shape

    if has_alpha and (rgba[..., 3] < 250).mean() > 0.05:
        fg = rgba[..., 3] > 127
        bg_kind = "transparent"
        bg_variation = 0.0
    else:
        bg_mask = _background_mask(img)
        fg = ~bg_mask
        lum = img.mean(2)[bg_mask]
        bg_variation = float(np.percentile(lum, 99) - np.percentile(lum, 1)) if lum.size else 0.0
        bg_kind = "flat" if bg_variation < 8 else "gradient"

    edges = {}
    for name, strip in {"top": fg[:3], "bottom": fg[-3:], "left": fg[:, :3].T, "right": fg[:, -3:].T}.items():
        hits = strip.any(0)
        if hits.mean() > 0.005:
            idx = np.nonzero(hits)[0]
            edges[name] = {"fraction": round(float(hits.mean()), 3), "from": int(idx.min()), "to": int(idx.max())}

    ys, xs = np.nonzero(fg)
    bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
    scale = max(1, math.ceil(target_height / h))
    issues = []
    if h < 2000:
        issues.append(f"Resolution {w}x{h} is below the ~3000-4096 px Live2D working size: upscale x{scale} with an anime-tuned upscaler before separation.")
    if bg_kind == "gradient":
        issues.append("Background is a gradient, not flat: use a matting/background-removal step rather than a colour key.")
    for e, info in edges.items():
        issues.append(f"Figure is cropped by the {e} edge ({info['fraction']*100:.0f}% of that edge): extend the canvas and complete the cut-off parts (outpaint + manual check).")
    if pil.format in ("JPEG", "WEBP"):
        issues.append(f"Lossy {pil.format} source: compression noise along line art will need cleanup after upscaling.")

    return {
        "file": str(path),
        "format": pil.format,
        "width": w,
        "height": h,
        "has_alpha": has_alpha,
        "background": bg_kind,
        "background_variation": round(bg_variation, 1),
        "figure_bbox": bbox,
        "figure_coverage": round(float(fg.mean()), 3),
        "cropped_edges": edges,
        "recommended_upscale": scale,
        "issues": issues,
        "_mask": fg,
    }


def annotate(path: Path, report: dict, out_png: Path) -> None:
    """Save an overview: the source with the detected figure outline and cropped edges marked."""
    base = Image.open(path).convert("RGB")
    fg = report["_mask"]
    overlay = np.asarray(base).astype(np.float32)
    overlay[~fg] = overlay[~fg] * 0.35 + np.array([40, 40, 60]) * 0.65
    im = Image.fromarray(overlay.astype(np.uint8))
    d = ImageDraw.Draw(im)
    w, h = im.size
    for e, info in report["cropped_edges"].items():
        a, b = info["from"], info["to"]
        box = {"top": (a, 0, b, 6), "bottom": (a, h - 7, b, h - 1), "left": (0, a, 6, b), "right": (w - 7, a, w - 1, b)}[e]
        d.rectangle(box, fill=(255, 40, 40))
    if report["figure_bbox"]:
        d.rectangle(report["figure_bbox"], outline=(80, 220, 255), width=2)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    im.save(out_png)


def write_report(report: dict, out_json: Path) -> None:
    out_json.parent.mkdir(parents=True, exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({k: v for k, v in report.items() if not k.startswith("_")}, f, indent=2)
