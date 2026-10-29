"""Shared helpers: manifest loading and reading layered PSDs into RGBA arrays."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np
from PIL import Image

DEFAULT_MANIFEST = Path(__file__).resolve().parent.parent / "layer_manifest.json"


def load_manifest(path: Optional[Path] = None) -> dict:
    with open(path or DEFAULT_MANIFEST, encoding="utf-8") as f:
        m = json.load(f)
    names = [l["name"] for g in m["groups"] for l in g["layers"]]
    dupes = {n for n in names if names.count(n) > 1}
    if dupes:
        raise ValueError(f"duplicate layer names in manifest: {sorted(dupes)}")
    return m


def manifest_layers(m: dict) -> List[dict]:
    return [dict(l, group=g["name"]) for g in m["groups"] for l in g["layers"]]


@dataclass
class RasterLayer:
    """A pixel layer read from a PSD, positioned on the canvas."""

    name: str
    image: np.ndarray  # (h, w, 4) uint8 RGBA, cropped to its bbox
    left: int
    top: int
    visible: bool
    path: str  # "Group/Sub/name"
    clipped: bool = False  # clipping mask onto the nearest unclipped layer below

    @property
    def area(self) -> int:
        return int((self.image[..., 3] > 0).sum()) if self.image.size else 0

    def on_canvas(self, width: int, height: int) -> np.ndarray:
        out = np.zeros((height, width, 4), np.uint8)
        if not self.image.size:
            return out
        h, w = self.image.shape[:2]
        x0, y0, x1, y1 = max(self.left, 0), max(self.top, 0), min(self.left + w, width), min(self.top + h, height)
        if x0 < x1 and y0 < y1:
            out[y0:y1, x0:x1] = self.image[y0 - self.top : y1 - self.top, x0 - self.left : x1 - self.left]
        return out


def read_psd_layers(path: Path) -> tuple[int, int, List[RasterLayer]]:
    """All pixel layers, top → bottom, with their group path. Requires psd-tools."""
    from psd_tools import PSDImage

    psd = PSDImage.open(path)
    out: List[RasterLayer] = []

    def walk(container, prefix: str) -> None:
        for layer in reversed(list(container)):  # psd-tools iterates bottom → top
            path_ = f"{prefix}/{layer.name}" if prefix else layer.name
            if layer.is_group():
                walk(layer, path_)
                continue
            x0, y0, x1, y1 = layer.bbox
            if x1 > x0 and y1 > y0:
                pil = layer.topil()
                img = np.asarray(pil.convert("RGBA") if pil is not None else Image.new("RGBA", (x1 - x0, y1 - y0)), dtype=np.uint8).copy()
            else:
                img = np.zeros((0, 0, 4), np.uint8)
            out.append(RasterLayer(layer.name.strip(), img, x0, y0, layer.visible, path_, bool(getattr(layer, "clipping", False))))

    walk(psd, "")
    return psd.width, psd.height, out


def crop_to_content(rgba: np.ndarray, left: int = 0, top: int = 0) -> tuple[np.ndarray, int, int]:
    """Trim fully transparent borders. Returns (image, left, top)."""
    alpha = rgba[..., 3] > 0
    if not alpha.any():
        return np.zeros((0, 0, 4), np.uint8), 0, 0
    ys, xs = np.nonzero(alpha)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    return rgba[y0:y1, x0:x1].copy(), left + int(x0), top + int(y0)


def index_by_name(layers: List[RasterLayer]) -> Dict[str, RasterLayer]:
    idx: Dict[str, RasterLayer] = {}
    for l in layers:
        idx.setdefault(l.name.lower(), l)
    return idx


def clipped_on_canvas(layers: List[RasterLayer], width: int, height: int) -> dict:
    """name → canvas RGBA with clipping masks applied (a clipped layer only shows where its
    base, the nearest unclipped layer below it, has alpha). Layers are given top → bottom."""
    out = {}
    base = None
    for l in reversed(layers):  # bottom → top
        img = l.on_canvas(width, height)
        if l.clipped and base is not None:
            img = img.copy()
            img[..., 3] = (img[..., 3].astype(np.uint16) * base // 255).astype(np.uint8)
        elif not l.clipped:
            base = img[..., 3].astype(np.uint16)
        out[l.name] = img
    return out
