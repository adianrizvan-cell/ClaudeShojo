"""Turn an automatic decomposition (e.g. See-through's PSD) into the Live2D layer
structure defined by layer_manifest.json — or, without a decomposition, build an
empty scaffold PSD for manual separation.

What it does automatically:
  * renames decomposition layers to manifest names and groups them;
  * splits unsplit paired parts (horns, wings, irides…) into L/R by connected components;
  * optional hi-res refinement: re-takes every *visible* pixel from the upscaled original
    (sharp, true linework) and keeps the decomposition's inpainted pixels only where a part
    was hidden;
  * adds every manifest layer that still needs manual work as an empty, hidden "TODO …" layer;
  * keeps unmatched decomposition layers in an "_Unsorted" group (nothing is thrown away);
  * adds the source image as a hidden reference layer.

It does NOT make the result rig-ready: see the TODO layers and `validate`.
"""
from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Optional

import numpy as np
from PIL import Image

from .common import RasterLayer, crop_to_content, load_manifest, manifest_layers, read_psd_layers
from .psd_writer import Group, Layer, write_psd

TODO_PREFIX = "TODO "
REFERENCE_NAME = "REFERENCE source (delete before Cubism import)"


def split_left_right(rgba: np.ndarray, center_x: float) -> tuple[np.ndarray, np.ndarray]:
    """Split a canvas-sized RGBA into (character-left, character-right).

    Character left is the viewer's right (x > center). Pixels are assigned by connected
    component so a part that crosses the centre line is not cut in half.
    """
    from scipy import ndimage

    alpha = rgba[..., 3] > 0
    labels, n = ndimage.label(alpha)
    left = np.zeros_like(rgba)
    right = np.zeros_like(rgba)
    if n == 0:
        return left, right
    centroids = ndimage.center_of_mass(alpha, labels, range(1, n + 1))
    for i, (_, cx) in enumerate(centroids, start=1):
        target = left if cx >= center_x else right
        m = labels == i
        target[m] = rgba[m]
    return left, right


def _upscale(rgba: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return np.asarray(Image.fromarray(rgba, "RGBA").resize(size, Image.LANCZOS))


def refine_with_source(layers: Dict[str, np.ndarray], order: List[str], source_rgb: np.ndarray) -> Dict[str, np.ndarray]:
    """Replace visible pixels with the hi-res source; hidden (inpainted) pixels stay.

    `layers` are canvas-sized RGBA at source resolution; `order` is top → bottom.
    A pixel belongs to the topmost layer whose alpha >= 50%.
    """
    h, w = source_rgb.shape[:2]
    owned = np.zeros((h, w), bool)
    out = {}
    for name in order:
        img = layers[name].copy()
        mine = (img[..., 3] >= 128) & ~owned
        img[mine, :3] = source_rgb[mine]
        owned |= mine
        out[name] = img
    return out


def organize(
    out_psd: Path,
    source: Path,
    decomposition: Optional[Path] = None,
    manifest_path: Optional[Path] = None,
    hires_source: Optional[Path] = None,
) -> dict:
    manifest = load_manifest(manifest_path)
    spec = manifest_layers(manifest)
    src_img = Image.open(hires_source or source).convert("RGBA")
    width, height = src_img.size
    report = {"matched": {}, "split": {}, "todo": [], "unsorted": [], "canvas": [width, height], "refined": bool(hires_source and decomposition)}

    # 1. Gather decomposition layers on the target canvas.
    decomp: Dict[str, np.ndarray] = {}
    decomp_order: List[str] = []
    if decomposition:
        dw, dh, raw = read_psd_layers(decomposition)
        for rl in raw:
            canvas = rl.on_canvas(dw, dh)
            if (dw, dh) != (width, height):
                canvas = _upscale(canvas, (width, height))
            key = rl.name.lower()
            if key in decomp:
                key = f"{key}#{len(decomp)}"
            decomp[key] = canvas
            decomp_order.append(key)
        if hires_source:
            decomp = refine_with_source(decomp, decomp_order, np.asarray(src_img)[..., :3])

    # 2. Match manifest layers.
    face = decomp.get("face")
    center_x = width / 2
    if face is not None and (face[..., 3] > 0).any():
        xs = np.nonzero((face[..., 3] > 0).any(0))[0]
        center_x = (xs.min() + xs.max()) / 2

    filled: Dict[str, np.ndarray] = {}
    used = set()
    for entry in spec:
        for alias in entry.get("from", []):
            if alias.lower() in decomp and alias.lower() not in used:
                filled[entry["name"]] = decomp[alias.lower()]
                used.add(alias.lower())
                report["matched"][entry["name"]] = alias
                break

    for whole, (left_name, right_name) in manifest.get("split_rules", {}).items():
        if whole in filled and left_name not in filled and right_name not in filled:
            l_img, r_img = split_left_right(filled.pop(whole), center_x)
            if (l_img[..., 3] > 0).any() and (r_img[..., 3] > 0).any():
                filled[left_name], filled[right_name] = l_img, r_img
                report["split"][whole] = [left_name, right_name]
            else:
                filled[whole] = np.maximum(l_img, r_img)

    # 3. Build the PSD tree.
    groups: List[Group] = []
    for g in manifest["groups"]:
        children: List[Layer] = []
        for entry in g["layers"]:
            name = entry["name"]
            if name in filled:
                img, left, top = crop_to_content(filled[name])
                if img.size:
                    children.append(Layer(name, img, left, top))
                    continue
            if name in [w for w in manifest.get("split_rules", {})] and any(n in filled for n in manifest["split_rules"][name]):
                continue  # whole layer replaced by its L/R parts
            if entry.get("from") and name in manifest.get("split_rules", {}):
                continue  # optional unsplit container that the decomposition did not produce
            children.append(Layer(TODO_PREFIX + name, None, visible=False))
            report["todo"].append(name)
        groups.append(Group(g["name"], children))

    unsorted = [k for k in decomp_order if k not in used]
    if unsorted:
        items = []
        for k in unsorted:
            img, left, top = crop_to_content(decomp[k])
            if img.size:
                items.append(Layer(k.split("#")[0], img, left, top))
                report["unsorted"].append(k)
        if items:
            groups.insert(0, Group("_Unsorted (from decomposition)", items))

    reference = np.asarray(src_img).copy()
    reference[..., 3] = 255
    groups.append(Layer(REFERENCE_NAME, reference, 0, 0, visible=not decomposition))
    write_psd(out_psd, width, height, groups)
    return report
