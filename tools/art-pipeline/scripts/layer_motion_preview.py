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


def mat(angle_deg: float = 0.0, pivot=(0.0, 0.0), dx=0.0, dy=0.0, sx=1.0, sy=1.0) -> np.ndarray:
    """Forward 3x3 transform: rotate/scale about `pivot`, then translate."""
    a = math.radians(angle_deg)
    px, py = pivot
    to = np.array([[1, 0, -px], [0, 1, -py], [0, 0, 1]], float)
    rs = np.array([[math.cos(a) * sx, -math.sin(a) * sy, 0], [math.sin(a) * sx, math.cos(a) * sy, 0], [0, 0, 1]], float)
    back = np.array([[1, 0, px + dx], [0, 1, py + dy], [0, 0, 1]], float)
    return back @ rs @ to


def place(img: Image.Image, box, fwd: np.ndarray, W: int, H: int):
    """Transform the layer's bbox crop by `fwd` (canvas coords) in a single resample.

    Only the transformed bbox is rendered, not the whole canvas; composing all of a
    layer's transforms into one matrix also avoids re-sampling the edges several times.
    Returns (image, (ox, oy)) or None when it lands off-canvas.
    """
    x0, y0, x1, y1 = box
    corners = fwd @ np.array([[x0, x1, x0, x1], [y0, y0, y1, y1], [1, 1, 1, 1]], float)
    ox, oy = max(0, int(math.floor(corners[0].min())) - 2), max(0, int(math.floor(corners[1].min())) - 2)
    ex, ey = min(W, int(math.ceil(corners[0].max())) + 3), min(H, int(math.ceil(corners[1].max())) + 3)
    if ex <= ox or ey <= oy:
        return None
    # output local (u, v) → canvas (u+ox, v+oy) → source canvas via fwd⁻¹ → crop (−x0, −y0)
    m = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]], float) @ np.linalg.inv(fwd) @ np.array([[1, 0, ox], [0, 1, oy], [0, 0, 1]], float)
    out = img.crop((x0, y0, x1, y1)).transform((ex - ox, ey - oy), Image.AFFINE, tuple(m[:2].ravel()), resample=Image.BICUBIC)
    return out, (ox, oy)


def bbox(a: np.ndarray):
    """Inclusive-exclusive (x0, y0, x1, y1) of a layer's visible pixels."""
    ys, xs = np.nonzero(a[..., 3] > 0)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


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
    boxes = {n: bbox(d.layers[n]) for n in d.order}
    for n in d.order:
        x0, y0, x1, y1 = boxes[n]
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
            box = boxes[n]
            dy_body = -breath
            if base in HEAD or n.startswith("front hair"):
                par = DEPTH.get("mouth" if n.startswith("mouth") else base, 0.5) * head_x
                ex, ey = (glance if base == "irides" else (0, 0))
                fwd = mat(head_z, neck_pivot, dx=par + ex, dy=dy_body + ey)
                if n.startswith("front hair ") and n in pivots:
                    lag = 2.2 * math.sin(2 * math.pi * 0.5 * t + hash(n) % 7) + 0.6 * head_z
                    fwd = fwd @ mat(lag, pivots[n])
                if n == "mouth open":
                    fwd = fwd @ mat(0, ((box[0] + box[2]) / 2, box[1]), sy=0.35 + 0.65 * mouth)
            elif n.startswith("wings-"):
                flap = 7 * math.sin(2 * math.pi * 0.6 * t) * (1 if n.endswith("-l") else -1)
                fwd = mat(flap, pivots[n], dy=dy_body)
            else:
                fwd = mat(dy=dy_body * (0.6 if n == "neck" else 1.0))
            placed = place(L[n], box, fwd, W, H)
            if placed is None:
                continue
            img, (ox, oy) = placed
            if base == "eyewhite":
                full = Image.new("L", (W, H), 0)
                full.paste(img.getchannel("A"), (ox, oy))
                eyewhite_mask[n[-1]] = full
            if base == "irides" and n[-1] in eyewhite_mask:
                # The eye white is the clip mask: irises only show inside the eye opening.
                clip = eyewhite_mask[n[-1]].crop((ox, oy, ox + img.width, oy + img.height))
                img.putalpha(Image.fromarray(np.minimum(np.asarray(img.getchannel("A")), np.asarray(clip))))
            frame.alpha_composite(img, dest=(ox, oy))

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
