"""Pre-flight checks for a Live2D PSD against layer_manifest.json.

Catches the problems that make a PSD painful or impossible to rig:
missing required parts, leftover TODO/reference layers, layers that are empty,
"solid" parts with enclosed holes (hidden areas not reconstructed), canvas too small,
and parts that still have the opaque source background baked in.
"""
from __future__ import annotations

from pathlib import Path
from typing import List, Optional

import numpy as np

from .common import load_manifest, manifest_layers, read_psd_layers
from .organize import REFERENCE_NAME, TODO_PREFIX


def hole_fraction(alpha: np.ndarray) -> float:
    """Share of a layer's filled area that is enclosed transparency (unreconstructed gaps)."""
    from scipy import ndimage

    solid = alpha > 127
    if not solid.any():
        return 0.0
    filled = ndimage.binary_fill_holes(solid)
    holes = filled & ~solid
    return float(holes.sum()) / float(filled.sum())


# Layers that intentionally are not part of the neutral (eyes open, mouth closed) picture.
STATE_LAYERS = ("mouth open", "eye close", "eye close-l", "eye close-r", "tongue", "upper teeth", "lower teeth", "tooth-t", "tooth-b")


def _is_state_layer(name: str) -> bool:
    n = name.lower()
    return any(n == s or n.startswith(s + "-") or n.startswith(s + " ") for s in STATE_LAYERS)


def content_checks(width: int, height: int, layers, source: Path, placement: Optional[tuple] = None) -> dict:
    """Pixel-level checks of real layer content against the source artwork.

    - fidelity: the visible layers, composited in PSD order, must reproduce the source
      wherever the source shows the character (mean colour error and coverage);
    - spill: layer pixels where the source shows only background (unwanted extras);
    - halo: semi-transparent edge pixels still carrying the source's grey background;
    - specks: tiny disconnected fragments inside a layer;
    - haze: faint (alpha < 50%) pixels away from any solid area.
    State layers (open mouth, closed eyes) are excluded from the neutral composite.
    """
    from PIL import Image
    from scipy import ndimage

    from .audit import _background_mask

    img = Image.open(source).convert("RGB")
    known = np.ones((height, width), bool)
    if placement is None:
        src = np.asarray(img.resize((width, height), Image.LANCZOS)).astype(np.float32)
    else:
        # the canvas holds the source scaled by k at an offset (e.g. widened for wing tips):
        # compare only where the source has pixels
        k, (ox, oy) = placement
        sw, sh = int(round(img.width * k)), int(round(img.height * k))
        scaled = np.asarray(img.resize((sw, sh), Image.LANCZOS)).astype(np.float32)
        src = np.zeros((height, width, 3), np.float32)
        known = np.zeros((height, width), bool)
        x0, y0 = int(round(ox)), int(round(oy))
        xs0, ys0 = max(0, -x0), max(0, -y0)
        xd0, yd0 = max(0, x0), max(0, y0)
        w = min(sw - xs0, width - xd0)
        h = min(sh - ys0, height - yd0)
        src[yd0 : yd0 + h, xd0 : xd0 + w] = scaled[ys0 : ys0 + h, xs0 : xs0 + w]
        known[yd0 : yd0 + h, xd0 : xd0 + w] = True
    fg = ~_background_mask(src) & known
    bg_color = np.median(src[~fg & known], 0) if (~fg & known).any() else np.array([235, 235, 235], np.float32)

    from .common import clipped_on_canvas

    comp = np.zeros((height, width, 3), np.float32)
    alpha = np.zeros((height, width), np.float32)
    per_layer = {}
    canvases = clipped_on_canvas(layers, width, height)
    for l in reversed([l for l in layers if l.visible and not _is_state_layer(l.name)]):  # bottom → top
        c = canvases[l.name].astype(np.float32)
        a = c[..., 3] / 255.0
        comp = c[..., :3] * a[..., None] + comp * (1 - a[..., None])
        alpha = a + alpha * (1 - a)
    for l in layers:
        img = l.image
        if not img.size:
            continue
        a = img[..., 3]
        solid = a >= 128
        faint = (a > 0) & (a < 128) & ~ndimage.binary_dilation(solid, iterations=2)
        labels, n = ndimage.label(a > 0)
        sizes = ndimage.sum(np.ones_like(a), labels, range(1, n + 1)) if n else np.array([])
        tiny = int((sizes < max(12, 0.00002 * width * height)).sum())
        edge = (a > 0) & (a < 250)
        if edge.any():
            px = img[..., :3][edge].astype(np.float32)
            grey = (np.abs(px - bg_color).max(1) < 14) & (px.max(1) - px.min(1) < 12)
            halo = float(grey.mean())
        else:
            halo = 0.0
        per_layer[l.name] = {"specks": tiny, "haze_px": int(faint.sum()), "halo": round(halo, 3)}

    covered = alpha > 0.5
    coverage = float((covered & fg).sum() / max(1, fg.sum()))
    err = np.abs(comp - src).mean(2)
    mae = float(err[fg & covered].mean()) if (fg & covered).any() else 255.0
    spill = float((covered & ~fg & known).sum() / max(1, (covered & known).sum()))
    return {"coverage": round(coverage, 4), "mean_abs_error": round(mae, 2), "spill": round(spill, 4), "layers": per_layer}


def validate(psd_path: Path, manifest_path: Optional[Path] = None, max_hole_fraction: float = 0.002, source: Optional[Path] = None,
             placement: Optional[tuple] = None, min_coverage: float = 0.98, max_mae: float = 12.0, holes_are_errors: bool = True) -> dict:
    """`placement` = (k, (ox, oy)) when the canvas holds the source scaled by k at an offset.
    min_coverage / max_mae: content limits; parts drawn separately (not cut from the source)
    legitimately differ from it in detail, so their provider sets looser limits."""
    manifest = load_manifest(manifest_path)
    width, height, layers = read_psd_layers(psd_path)
    by_name = {}
    for l in layers:
        by_name.setdefault(l.name, l)
    errors: List[str] = []
    warnings: List[str] = []
    checked = {}

    if height < manifest["canvas"]["min_height"]:
        errors.append(f"Canvas is {width}x{height}; Live2D work needs at least {manifest['canvas']['min_height']} px height (recommended {manifest['canvas']['recommended_height']}).")

    for l in layers:
        if l.name.startswith(TODO_PREFIX.strip()):
            errors.append(f"Unfinished layer '{l.name}' ({l.path}): draw/separate it or delete it.")
        elif l.name == REFERENCE_NAME:
            errors.append("The reference layer is still in the PSD: delete it before importing into Cubism.")
        elif l.area == 0:
            warnings.append(f"Layer '{l.name}' ({l.path}) is empty.")
        elif l.image[..., 3].min() == 255 and l.image.shape[0] * l.image.shape[1] > 0.5 * width * height:
            errors.append(f"Layer '{l.name}' is fully opaque and canvas-sized: background not removed.")

    for entry in manifest_layers(manifest):
        name = entry["name"]
        layer = by_name.get(name)
        status = "ok"
        if layer is None or layer.area == 0:
            status = "missing"
            if entry.get("required"):
                errors.append(f"Required layer '{name}' ({entry['group']}) is missing or empty.")
        elif not layer.visible:
            status = "hidden"
            warnings.append(f"Layer '{name}' is hidden; Cubism imports it hidden too.")
        if layer is not None and layer.area and entry.get("solid"):
            frac = hole_fraction(layer.image[..., 3])
            if frac > max_hole_fraction:
                status = "holes"
                if holes_are_errors:
                    errors.append(f"Layer '{name}' has enclosed holes ({frac*100:.2f}% of its area): reconstruct the hidden parts.")
                else:
                    warnings.append(f"Layer '{name}' has enclosed gaps ({frac*100:.2f}% of its area) as drawn: check they stay hidden when parts move.")
        checked[name] = status

    known = {e["name"] for e in manifest_layers(manifest)}
    extra = sorted({l.name for l in layers if l.name not in known and not l.name.startswith(TODO_PREFIX.strip()) and l.name != REFERENCE_NAME})
    if extra:
        warnings.append(f"{len(extra)} layer(s) not in the manifest (fine if intentional): {', '.join(extra[:12])}{'…' if len(extra) > 12 else ''}")

    content = None
    if source is not None:
        content = content_checks(width, height, layers, source, placement)
        if content["coverage"] < min_coverage:
            errors.append(f"Layers cover only {content['coverage']*100:.1f}% of the character in the source (need ≥ {min_coverage*100:.0f}%): parts are missing.")
        if content["mean_abs_error"] > max_mae:
            errors.append(f"Composited layers differ from the source by {content['mean_abs_error']:.1f}/255 on average (limit {max_mae:g}): wrong order, colours or content.")
        if content["spill"] > 0.03:
            warnings.append(f"{content['spill']*100:.1f}% of visible layer pixels fall on source background (extra content outside the character).")
        for name, m in content["layers"].items():
            if m["halo"] > 0.25:
                warnings.append(f"Layer '{name}': {m['halo']*100:.0f}% of its soft edge is source-background grey (halo).")
            if m["specks"] > 25:
                warnings.append(f"Layer '{name}': {m['specks']} tiny disconnected fragments (stray specks).")
            if m["haze_px"] > 0.002 * width * height:
                warnings.append(f"Layer '{name}': {m['haze_px']} faint semi-transparent pixels away from its solid area (haze).")
    return {"psd": str(psd_path), "canvas": [width, height], "layers": len(layers), "ok": not errors, "errors": errors, "warnings": warnings, "checked": checked, "content": content}
