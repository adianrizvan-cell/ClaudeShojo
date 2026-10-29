"""Layer motion preview: animate a layered PSD with rigid per-layer transforms.

This is NOT a Live2D rig. Each layer only gets rotation/translation (head sway with
parallax by depth, wing flaps, breathing), layer swaps (blink to the closed-eye layers,
talking with the open mouth) and an iris glance clipped by the eye white. It shows whether
the layers hold up when they move apart; mesh deformation comes from rigging.
"""
from __future__ import annotations

import math
import subprocess
import tempfile
from pathlib import Path
from typing import Dict, List, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FPS = 24
BLINKS = [1.2, 3.7, 5.9, 6.25]
TALK = (2.2, 4.8)
# parallax depth for a head turn (front = larger); prefixes of layer names
DEPTH = [("front hair", 1.0), ("eyebrow", 0.7), ("eye close", 0.6), ("eyelash", 0.6), ("irides", 0.65), ("eyewhite", 0.55),
         ("mouth", 0.45), ("nose", 0.4), ("face", 0.3), ("ears", 0.25), ("headwear", 0.2), ("back hair", -0.3)]
HEAD = tuple(p for p, _ in DEPTH)


def _font(size):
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


def _prefix(name: str) -> str:
    for p, _ in DEPTH:
        if name.startswith(p):
            return p
    return name


def _bbox(a: np.ndarray):
    ys, xs = np.nonzero(a > 0)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def _place(img: np.ndarray, box, fwd: np.ndarray, W: int, H: int):
    """Transform the premultiplied crop `box` of `img` by `fwd` in one resample."""
    x0, y0, x1, y1 = box
    corners = fwd @ np.array([[x0, x1, x0, x1], [y0, y0, y1, y1], [1, 1, 1, 1]], float)
    ox, oy = max(0, int(math.floor(corners[0].min())) - 2), max(0, int(math.floor(corners[1].min())) - 2)
    ex, ey = min(W, int(math.ceil(corners[0].max())) + 3), min(H, int(math.ceil(corners[1].max())) + 3)
    if ex <= ox or ey <= oy:
        return None
    m = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]], float) @ np.linalg.inv(fwd) @ np.array([[1, 0, ox], [0, 1, oy], [0, 0, 1]], float)
    out = cv2.warpAffine(img[y0:y1, x0:x1], m[:2], (ex - ox, ey - oy), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    return out, (ox, oy)


def load_layers(psd: Path, height: int) -> Tuple[Dict[str, np.ndarray], List[str], Dict[str, str], Tuple[int, int]]:
    """Premultiplied float RGBA per layer at preview scale, order top → bottom, clip bases."""
    from .common import read_psd_layers

    W0, H0, raw = read_psd_layers(psd)
    k = height / H0
    W, H = int(round(W0 * k)), int(round(H0 * k))
    layers, order, clip = {}, [], {}
    base = None
    for l in reversed(raw):  # bottom → top to find clip bases
        if l.clipped and base is not None:
            clip[l.name] = base
        elif not l.clipped:
            base = l.name
    for l in raw:
        if not l.visible and not any(l.name.startswith(s) for s in ("eye close", "mouth open")):
            continue
        rgba = l.on_canvas(W0, H0).astype(np.float32)
        a = rgba[..., 3:4] / 255
        pre = np.dstack([rgba[..., :3] * a, a])
        layers[l.name] = cv2.resize(pre, (W, H), interpolation=cv2.INTER_AREA)
        order.append(l.name)
    return layers, order, clip, (W, H)


def render(psd: Path, out: Path, seconds: float = 8.0, height: int = 720, title: str = "Layer motion preview — NOT a Live2D rig") -> dict:
    L, order, clip, (W, H) = load_layers(psd, height)
    boxes = {n: _bbox(L[n][..., 3]) for n in order if L[n][..., 3].any()}
    order = [n for n in order if n in boxes]
    face = boxes.get("face")
    if face is None:
        raise ValueError("no 'face' layer: can't find the head pivot")
    neck_pivot = ((face[0] + face[2]) / 2, face[3])
    span = face[3] - face[1]
    pivots = {}
    for n in order:
        x0, y0, x1, y1 = boxes[n]
        if n.startswith("wings-"):
            # wing root on the body side: the character's left wing is on the viewer's right
            pivots[n] = (x0 if n.endswith("-l") else x1, (y0 + y1) / 2)
    yy = np.linspace(0, 1, H)[:, None, None]
    backdrop = (np.array([214, 222, 236]) * (1 - yy) + np.array([180, 190, 210]) * yy) * np.ones((H, W, 1))
    has = lambda p: any(n.startswith(p) for n in order)
    label_font, small = _font(max(14, height // 28)), _font(max(11, height // 40))
    tmp = Path(tempfile.mkdtemp())
    n_frames = int(seconds * FPS)
    for i in range(n_frames):
        t = i / FPS
        head_z = 3.0 * math.sin(2 * math.pi * 0.17 * t) + 1.0 * math.sin(2 * math.pi * 0.41 * t + 1)
        head_x = 0.012 * W * math.sin(2 * math.pi * 0.11 * t + 0.5)  # parallax for depth 1
        breath = 0.0025 * H * math.sin(2 * math.pi * 0.27 * t)
        glance = (0.006 * W * max(0.0, math.sin(2 * math.pi * 0.13 * t - 1.0)), 0.0)
        blink = has("eye close") and any(b <= t < b + 0.14 for b in BLINKS)
        talking = has("mouth open") and TALK[0] <= t < TALK[1]
        mouth = max(0.0, math.sin(2 * math.pi * 3.1 * t) * 0.6 + math.sin(2 * math.pi * 1.7 * t) * 0.4) if talking else 0.0
        frame = backdrop.astype(np.float32).copy()
        clip_alpha = {}
        for n in reversed(order):  # bottom → top
            p = _prefix(n)
            if p in ("irides", "eyewhite", "eyelash") and blink:
                continue
            if p == "eye close" and not blink:
                continue
            if n.startswith("mouth open") and mouth < 0.15:
                continue
            if n.startswith("mouth close") and mouth >= 0.15:
                continue
            box = boxes[n]
            if p in HEAD:
                depth = dict(DEPTH)[p]
                ex, ey = glance if p == "irides" else (0.0, 0.0)
                fwd = mat(head_z, neck_pivot, dx=depth * head_x + ex, dy=-breath + ey)
                if n.startswith("mouth open"):
                    fwd = fwd @ mat(0, ((box[0] + box[2]) / 2, box[1]), sy=0.35 + 0.65 * mouth)
            elif n.startswith("wings-"):
                flap = 6 * math.sin(2 * math.pi * 0.6 * t) * (1 if n.endswith("-l") else -1)
                fwd = mat(flap, pivots[n], dy=-breath)
            else:
                fwd = mat(dy=-breath * (0.6 if n == "neck" else 1.0))
            placed = _place(L[n], box, fwd, W, H)
            if placed is None:
                continue
            img, (ox, oy) = placed
            h, w = img.shape[:2]
            if n in clip.values():
                full = np.zeros((H, W), np.float32)
                full[oy : oy + h, ox : ox + w] = img[..., 3]
                clip_alpha[n] = full
            if n in clip and clip[n] in clip_alpha:
                img = img * clip_alpha[clip[n]][oy : oy + h, ox : ox + w, None]
            a = img[..., 3:4]
            frame[oy : oy + h, ox : ox + w] = img[..., :3] + frame[oy : oy + h, ox : ox + w] * (1 - a)
        im = Image.fromarray(frame.clip(0, 255).astype(np.uint8))
        dr = ImageDraw.Draw(im)
        bar = max(40, height // 11)
        dr.rectangle([0, 0, W, bar], fill=(36, 21, 47))
        dr.text((12, 6), title, fill=(255, 214, 168), font=label_font)
        state = "blink (your closed-eye drawing)" if blink else "talking (your open-mouth drawing)" if mouth >= 0.15 else "idle: breathing, head sway, iris glance, wings"
        dr.text((12, bar // 2 + 4), f"rigid per-layer transforms only · {state}", fill=(235, 225, 240), font=small)
        im.save(tmp / f"f{i:04d}.png")
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", str(tmp / "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-crf", "20", str(out)], check=True)
    for f in tmp.glob("*.png"):
        f.unlink()
    return {"frames": n_frames, "size": [W, H], "seconds": seconds}
