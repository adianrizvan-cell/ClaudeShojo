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


def validate(psd_path: Path, manifest_path: Optional[Path] = None, max_hole_fraction: float = 0.002) -> dict:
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
                errors.append(f"Layer '{name}' has enclosed holes ({frac*100:.2f}% of its area): reconstruct the hidden parts.")
        checked[name] = status

    known = {e["name"] for e in manifest_layers(manifest)}
    extra = sorted({l.name for l in layers if l.name not in known and not l.name.startswith(TODO_PREFIX.strip()) and l.name != REFERENCE_NAME})
    if extra:
        warnings.append(f"{len(extra)} layer(s) not in the manifest (fine if intentional): {', '.join(extra[:12])}{'…' if len(extra) > 12 else ''}")

    return {"psd": str(psd_path), "canvas": [width, height], "layers": len(layers), "ok": not errors, "errors": errors, "warnings": warnings, "checked": checked}
