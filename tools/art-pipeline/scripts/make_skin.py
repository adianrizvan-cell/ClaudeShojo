"""Accessories for her "Propeller cap & lollipop" skin, from the photos in art/skins/propeller/.

Cuts each object out of its plain background, adds a thin dark outline so it sits
with her line art, splits the propeller off the cap (it spins in the app), makes a bitten copy of the
lollipop (she takes a bite when a task succeeds), and writes
resources/skins/propeller/{cap,propeller,lollipop,lollipop_bitten}.png plus skin.json.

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


def bite(rgba: np.ndarray) -> np.ndarray:
    """The lollipop with a scalloped bite out of the candy's upper left (towards her mouth)."""
    a = rgba[..., 3] > 128
    h, w = a.shape
    # The candy is the rows wider than the stick; fit a circle to them.
    widths = a.sum(1)
    candy = a & (widths > widths.max() * 0.25)[:, None]
    ys, xs = np.nonzero(candy)
    cy, cx = ys.mean(), xs.mean()
    r = (xs.max() - xs.min() + ys.max() - ys.min()) / 4
    yy, xx = np.mgrid[:h, :w]
    hole = np.zeros_like(a)
    for deg, dist, rad in ((200, 0.98, 0.24), (178, 1.02, 0.2), (222, 1.0, 0.19)):
        t = np.radians(deg)
        bx, by = cx + np.cos(t) * r * dist, cy + np.sin(t) * r * dist
        hole |= (xx - bx) ** 2 + (yy - by) ** 2 <= (r * rad) ** 2
    out = rgba.copy()
    out[hole, 3] = 0
    # Ink along the new edge so the bite reads like her line art.
    edge = ndi.binary_dilation(hole, disk(max(3, round(r * 0.03)))) & ~hole & (rgba[..., 3] > 0)
    out[edge, :3] = INK.astype(np.uint8)
    out[edge, 3] = 255
    return out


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
    lscale = 480 / lrgba.shape[0]
    lim = save(lrgba, "lollipop.png", lscale)
    save(bite(lrgba), "lollipop_bitten.png", lscale)
    meta = {
        "cap": {"file": "cap.png", "size": [round(full.shape[1] * scale), round(full.shape[0] * scale)]},
        "propeller": {"file": "propeller.png", "pivotX": round(stem_x / full.shape[1], 4)},
        "lollipop": {"file": "lollipop.png", "size": [lim.width, lim.height]},
    }
    (OUT / "skin.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
