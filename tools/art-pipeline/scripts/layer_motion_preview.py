"""Animate the automatically decomposed layers to check they work for motion.

This is a LAYER PREVIEW, not a Live2D rig: each layer only gets rigid transforms
(rotation, parallax shift, swaps for blink/mouth). It shows whether the separation,
hidden-area fills and generated states hold up when parts move apart — the
mesh deformation of a real rig comes from the rigging step (PSD2Live / Cubism).

    python tools/art-pipeline/scripts/layer_motion_preview.py --out art/decomposition/layer_preview.mp4
"""
from __future__ import annotations

import argparse
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/art-pipeline"))
from shojo_art.decompose import decompose  # noqa: E402

FPS = 24
SECONDS = 8.0
BLINKS = [1.2, 3.7, 5.9, 6.25]
TALK = (2.2, 4.8)

# How far each layer shifts with head turn (parallax depth, front = larger).
DEPTH = {"front hair": 1.0, "eye close": 0.6, "eyelash": 0.6, "irides": 0.65, "eyewhite": 0.55, "mouth": 0.45, "face": 0.3, "headwear": 0.2, "back hair": -0.25}
HEAD = ("front hair", "eye close", "eyelash", "irides", "eyewhite", "mouth", "face", "headwear", "back hair")


def font(size):
    for f in ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"]:
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def affine(img: Image.Image, angle_deg: float, pivot, dx=0.0, dy=0.0, sx=1.0, sy=1.0) -> Image.Image:
    """Rotate/scale about `pivot`, then translate. PIL wants the output→input mapping."""
    a = math.radians(angle_deg)
    cos, sin = math.cos(a), math.sin(a)
    px, py = pivot
    # forward: p' = R·S·(p - pivot) + pivot + t   →   inverse: p = S⁻¹·R⁻¹·(p' - pivot - t) + pivot
    m00, m01 = cos / sx, sin / sx
    m10, m11 = -sin / sy, cos / sy
    ox, oy = -px - dx, -py - dy
    c = m00 * ox + m01 * oy + px
    f = m10 * ox + m11 * oy + py
    return img.transform(img.size, Image.AFFINE, (m00, m01, c, m10, m11, f), resample=Image.BICUBIC)


def bbox(a: np.ndarray):
    ys, xs = np.nonzero(a[..., 3] > 0)
    return xs.min(), ys.min(), xs.max(), ys.max()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", type=Path, default=ROOT / "art/source/claude-chan_bust.webp")
    ap.add_argument("--out", type=Path, default=ROOT / "art/decomposition/layer_preview.mp4")
    ap.add_argument("--size", type=int, default=720)
    args = ap.parse_args()

    d = decompose(args.image, scale=1)
    lm = d.landmarks
    W, H = d.width, d.height
    L = {n: Image.fromarray(d.layers[n], "RGBA") for n in d.order}
    span = lm["chin_y"] - lm["eye_y"]
    neck_pivot = (lm["center_x"], lm["chin_y"] + 0.15 * span)
    pivots = {}
    for n in d.order:
        x0, y0, x1, y1 = bbox(d.layers[n])
        if n.startswith("front hair "):
            pivots[n] = ((x0 + x1) / 2, y0)  # locks hang from their top
        elif n.startswith("wings-"):
            pivots[n] = (x0 if n.endswith("-l") else x1, (y0 + y1) / 2)  # wing root on the body side

    # Backdrop: a soft desktop-like gradient so the transparency reads.
    yy = np.linspace(0, 1, H)[:, None, None]
    bg = (np.array([214, 222, 236]) * (1 - yy) + np.array([180, 190, 210]) * yy) * np.ones((H, W, 1))
    backdrop = Image.fromarray(bg.astype(np.uint8), "RGB").convert("RGBA")
    label_font, small = font(26), font(18)

    tmp = Path(tempfile.mkdtemp())
    n_frames = int(SECONDS * FPS)
    for i in range(n_frames):
        t = i / FPS
        head_z = 3.5 * math.sin(2 * math.pi * 0.17 * t) + 1.2 * math.sin(2 * math.pi * 0.41 * t + 1)
        head_x = 10 * math.sin(2 * math.pi * 0.11 * t + 0.5)  # px of parallax for depth 1
        breath = 2.5 * math.sin(2 * math.pi * 0.27 * t)
        glance = (6 * max(0.0, math.sin(2 * math.pi * 0.13 * t - 1.0)), 0.0)
        blink = any(b <= t < b + 0.14 for b in BLINKS)
        talking = TALK[0] <= t < TALK[1]
        mouth = max(0.0, math.sin(2 * math.pi * 3.1 * t) * 0.6 + math.sin(2 * math.pi * 1.7 * t) * 0.4) if talking else 0.0

        frame = backdrop.copy()
        eyewhite_mask = {}
        for n in reversed(d.order):  # bottom → top
            base = n.rsplit("-", 1)[0] if n.endswith(("-l", "-r")) and not n.startswith("front hair ") else n
            if n.startswith("front hair "):
                base = "front hair"
            if base in ("irides", "eyewhite", "eyelash") and blink:
                continue
            if base == "eye close" and not blink:
                continue
            if n == "mouth open" and mouth < 0.15:
                continue
            if n == "mouth close" and mouth >= 0.15:
                continue
            img = L[n]
            dy_body = -breath
            if base in HEAD or n.startswith("front hair"):
                par = DEPTH.get("mouth" if n.startswith("mouth") else base, 0.5) * head_x
                ex, ey = (glance if base == "irides" else (0, 0))
                if n == "mouth open":
                    x0, y0, x1, y1 = bbox(d.layers[n])
                    img = affine(img, 0, ((x0 + x1) / 2, y0), sy=0.35 + 0.65 * mouth)
                if n.startswith("front hair ") and n in pivots:
                    lag = 2.2 * math.sin(2 * math.pi * 0.5 * t + hash(n) % 7) + 0.6 * head_z
                    img = affine(img, lag, pivots[n])
                img = affine(img, head_z, neck_pivot, dx=par + ex, dy=dy_body + ey)
                if base == "eyewhite":
                    eyewhite_mask[n[-1]] = img.getchannel("A")
                if base == "irides" and n[-1] in eyewhite_mask:
                    # The eye white is the clip mask: irises only show inside the eye opening.
                    a = np.minimum(np.asarray(img.getchannel("A")), np.asarray(eyewhite_mask[n[-1]]))
                    img.putalpha(Image.fromarray(a))
            elif n.startswith("wings-"):
                flap = 7 * math.sin(2 * math.pi * 0.6 * t) * (1 if n.endswith("-l") else -1)
                img = affine(img, flap, pivots[n], dy=dy_body)
            else:
                img = affine(img, 0, (0, 0), dy=dy_body * (0.6 if n == "neck" else 1.0))
            frame.alpha_composite(img)

        out = frame.convert("RGB").resize((args.size, args.size), Image.LANCZOS)
        dr = ImageDraw.Draw(out)
        dr.rectangle([0, 0, args.size, 64], fill=(36, 21, 47))
        dr.text((16, 8), "Layer motion preview — NOT a Live2D rig", fill=(255, 214, 168), font=label_font)
        state = "blink (generated closed eyes)" if blink else "talking (generated open mouth)" if mouth >= 0.15 else "idle: breathing, head sway, hair locks, wings"
        dr.text((16, 38), f"rigid per-layer transforms only · {state}", fill=(235, 225, 240), font=small)
        out.save(tmp / f"f{i:04d}.png")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", str(tmp / "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", str(args.out)],
        check=True,
    )
    print(f"wrote {args.out} ({n_frames} frames, {SECONDS:.0f} s)")


if __name__ == "__main__":
    main()
