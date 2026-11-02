"""Turn the emote drawings in art/emotes/raw into transparent PNGs for the thought bubble.

Stickers (a drawing with a white die-cut border on a plain background): the background
is the border-connected region of the background colour; the die-cut is rebuilt as a
smooth white border around everything that isn't background (stray bits such as sweat
drops or text are merged into one shape), and the original pixels are kept inside.
Portraits (a full illustration): a round crop with a white ring and a dark outline.

    python3 tools/art-pipeline/scripts/make_emotes.py [--size 256] [--character codex]

With --character codex it reads art/characters/codex/emotes and writes
resources/characters/codex/emotes, plus her stand-in body (body.png, from the standing
sticker named by "body" in emotes.json) until she has a Live2D rig.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[3]
RAW = ROOT / "art/emotes/raw"
OUT = ROOT / "resources/emotes"
INK = np.array([40, 26, 30], np.float32)


def disk(r: int) -> np.ndarray:
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    return x * x + y * y <= r * r


def smooth_alpha(mask: np.ndarray, sigma: float) -> np.ndarray:
    """Anti-aliased edge for a binary shape."""
    soft = ndi.gaussian_filter(mask.astype(np.float32), sigma)
    return np.clip((soft - 0.5) * 2.5 + 0.5, 0, 1)


def sticker(rgb: np.ndarray, tol: float = 14.0, bg_sat: float = 14.0) -> np.ndarray:
    H, W, _ = rgb.shape
    f = rgb.astype(np.float32)
    edge = np.concatenate([f[0], f[-1], f[:, 0], f[:, -1]])
    bg_col = np.median(edge, 0)
    # Background: close to the border colour (gradients allowed via a generous tolerance
    # on value, a tight one on saturation), and connected to the image edge.
    sat = f.max(-1) - f.min(-1)
    # A tinted background ("bgSat" in emotes.json) needs a looser saturation test.
    near = (np.abs(f - bg_col).max(-1) < tol + 12) & (sat < bg_sat)
    lab, _ = ndi.label(near)
    border_labels = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, border_labels[border_labels > 0])
    art = ~bg
    # drop JPEG specks
    lab, n = ndi.label(art)
    if n:
        sizes = ndi.sum(art, lab, range(1, n + 1))
        art = np.isin(lab, 1 + np.nonzero(sizes >= 40)[0])
    scale = max(H, W) / 1024
    pad = int(round(14 * scale))
    gap = int(round(26 * scale))
    # die-cut: grow, merge nearby islands, fill holes
    cut = ndi.binary_dilation(art, disk(pad))
    cut = ndi.binary_closing(np.pad(cut, gap), disk(gap))[gap:-gap, gap:-gap]
    cut = ndi.binary_fill_holes(cut)
    out = np.zeros((H, W, 4), np.float32)
    white = np.array([255, 255, 255], np.float32)
    out[..., :3] = np.where(bg[..., None], white, f)
    alpha = smooth_alpha(cut, 1.2 * scale)
    # thin dark rim on the die-cut so the white border reads on a white bubble
    rim = np.clip(smooth_alpha(ndi.binary_dilation(cut, disk(max(1, int(2 * scale)))), 1.2 * scale) - alpha, 0, 1)
    out[..., :3] = out[..., :3] * alpha[..., None] + INK * rim[..., None]
    a = alpha + rim
    out[..., :3] /= np.maximum(a, 1e-6)[..., None]
    out[..., 3] = a * 255
    return out


def portrait(rgb: np.ndarray, cx: int, cy: int, r: int) -> np.ndarray:
    f = rgb.astype(np.float32)
    ring = int(round(r * 0.06))
    R = r + ring + 3
    pad = R + 2
    src = np.pad(f, ((pad, pad), (pad, pad), (0, 0)), mode="edge")
    cx, cy = cx + pad, cy + pad
    crop = src[cy - R : cy + R, cx - R : cx + R]
    yy, xx = np.mgrid[-R:R, -R:R] + 0.5
    d = np.hypot(xx, yy)
    def band(lo, hi):
        return np.clip(hi - d + 0.5, 0, 1) * np.clip(d - lo + 0.5, 0, 1)
    pic = np.clip(r - d + 0.5, 0, 1)
    white = band(r, r + ring)
    ink = band(r + ring, r + ring + 3)
    out = np.zeros(crop.shape[:2] + (4,), np.float32)
    rgb_out = crop * pic[..., None] + 255 * white[..., None] + INK * ink[..., None]
    a = pic + white + ink
    out[..., :3] = rgb_out / np.maximum(a, 1e-6)[..., None]
    out[..., 3] = a * 255
    return out


def finish(rgba: np.ndarray, size: int) -> Image.Image:
    a = rgba[..., 3] > 0
    ys, xs = np.nonzero(a)
    rgba = rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    h, w = rgba.shape[:2]
    side = max(h, w)
    sq = np.zeros((side, side, 4), np.float32)
    sq[(side - h) // 2 : (side - h) // 2 + h, (side - w) // 2 : (side - w) // 2 + w] = rgba
    # resize premultiplied so edges don't pick up dark fringes
    pm = sq.copy()
    pm[..., :3] *= pm[..., 3:4] / 255
    im = Image.fromarray(np.clip(pm, 0, 255).astype(np.uint8), "RGBA").resize((size, size), Image.LANCZOS)
    arr = np.asarray(im).astype(np.float32)
    al = arr[..., 3:4] / 255
    arr[..., :3] = np.where(al > 0, arr[..., :3] / np.maximum(al, 1e-6), 0)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--size", type=int, default=256)
    ap.add_argument("--character", default="claude")
    args = ap.parse_args()
    raw, out = RAW, OUT
    if args.character != "claude":
        raw = ROOT / f"art/characters/{args.character}/emotes/raw"
        out = ROOT / f"resources/characters/{args.character}/emotes"
    spec = json.loads((raw.parent / "emotes.json").read_text())
    counts: dict[str, int] = {}
    for name, s in spec.items():
        if name.startswith("_"):
            continue
        rgb = np.asarray(Image.open(raw / name).convert("RGB"))
        rgba = sticker(rgb, bg_sat=s.get("bgSat", 14)) if s["kind"] == "sticker" else portrait(rgb, *s["circle"])
        key = s["key"]
        counts[key] = counts.get(key, 0) + 1
        dest = out / key / f"{counts[key]:02d}.png"
        dest.parent.mkdir(parents=True, exist_ok=True)
        finish(rgba, args.size).save(dest, optimize=True)
        print(f"{name} -> {dest.relative_to(ROOT)}")
    body = spec.get("_body")
    if body:
        rgba = sticker(np.asarray(Image.open(raw / body).convert("RGB")))
        a = rgba[..., 3] > 0
        ys, xs = np.nonzero(a)
        rgba = rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
        dest = out.parent / "body.png"
        Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), "RGBA").save(dest, optimize=True)
        print(f"{body} -> {dest.relative_to(ROOT)} (stand-in body)")


if __name__ == "__main__":
    main()
