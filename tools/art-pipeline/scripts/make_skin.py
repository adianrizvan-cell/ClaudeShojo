"""Accessories for her "Propeller cap & lollipop" skin, from the photos in art/skins/propeller/.

Cuts each object out of its plain background, adds a thin dark outline so it sits
with her line art, splits the propeller off the cap (it spins in the app), and writes
resources/skins/propeller/{cap,propeller,lollipop}.png plus skin.json (sizes, pivots).

    python3 tools/art-pipeline/scripts/make_skin.py
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "art/skins/propeller"
OUT = ROOT / "resources/skins/propeller"
INK = np.array([52, 34, 40], np.float32)


def disk(r: int) -> np.ndarray:
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    return x * x + y * y <= r * r


def cut(rgb: np.ndarray, max_sat: float = 28, min_val: float = 0) -> np.ndarray:
    """Alpha for an object on a plain, unsaturated background (shadows included)."""
    f = rgb.astype(np.float32)
    sat = f.max(-1) - f.min(-1)
    bgish = (sat < max_sat) & (f.max(-1) >= min_val)
    lab, _ = ndi.label(bgish)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, edge[edge > 0])
    obj = ndi.binary_fill_holes(~bg)
    lab, n = ndi.label(obj)
    sizes = ndi.sum(obj, lab, range(1, n + 1))
    obj = np.isin(lab, 1 + np.nonzero(sizes >= 0.002 * obj.size)[0])
    obj = ndi.binary_opening(obj, disk(1))
    soft = ndi.gaussian_filter(obj.astype(np.float32), 1.0)
    return np.clip((soft - 0.5) * 2.2 + 0.5, 0, 1)


def outline(rgb: np.ndarray, alpha: np.ndarray, width: float) -> np.ndarray:
    """RGBA with a dark outline of `width` px around the object."""
    r = max(1, int(round(width)))
    ring = ndi.gaussian_filter(ndi.binary_dilation(alpha > 0.5, disk(r)).astype(np.float32), 0.8)
    a = np.clip(np.maximum(alpha, ring), 0, 1)
    col = rgb.astype(np.float32) * alpha[..., None] + INK * (a - alpha)[..., None]
    col = col / np.maximum(a, 1e-6)[..., None]
    return np.dstack([np.clip(col, 0, 255), a * 255]).astype(np.uint8)


def crop(rgba: np.ndarray, pad: int = 4) -> tuple[np.ndarray, tuple[int, int]]:
    ys, xs = np.nonzero(rgba[..., 3] > 0)
    y0, x0 = max(0, ys.min() - pad), max(0, xs.min() - pad)
    return rgba[y0 : ys.max() + pad + 1, x0 : xs.max() + pad + 1], (x0, y0)


def save(rgba: np.ndarray, name: str, scale: float) -> Image.Image:
    im = Image.fromarray(rgba, "RGBA")
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    im.save(OUT / name, optimize=True)
    return im


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    # --- cap + propeller ---------------------------------------------------------
    hat = np.asarray(Image.open(SRC / "propeller_cap.webp").convert("RGB"))
    a = cut(hat)
    rgba = outline(hat, a, 5)
    full, (x0, y0) = crop(rgba)
    # The cap's crown starts where the stem meets it; everything above spins.
    split = 790 - y0
    stem_x = 832 - x0
    cap = full.copy()
    cap[:split] = 0
    prop = full.copy()
    prop[split:] = 0
    scale = 600 / full.shape[1]
    save(cap, "cap.png", scale)
    save(prop, "propeller.png", scale)
    # --- lollipop ------------------------------------------------------------------
    lol = np.asarray(Image.open(SRC / "lollipop.png").convert("RGB"))
    la = cut(lol, max_sat=18, min_val=200)
    lrgba, _ = crop(outline(lol, la, 3))
    lim = save(lrgba, "lollipop.png", 360 / lrgba.shape[0])
    meta = {
        "cap": {"file": "cap.png", "size": [round(full.shape[1] * scale), round(full.shape[0] * scale)]},
        "propeller": {"file": "propeller.png", "pivotX": round(stem_x / full.shape[1], 4)},
        "lollipop": {"file": "lollipop.png", "size": [lim.width, lim.height]},
    }
    (OUT / "skin.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
