"""Automatic layer decomposition for clean, front-facing, cel-shaded anime busts.

Classical computer vision only (no model weights), so it runs anywhere, including on
a Mac with no GPU. It is a fallback for learned decomposers such as See-through:
it relies on the art having clear line work and distinct colour regions, and it
reports the landmarks it found so failures are visible rather than silent.

Pipeline:
  1. background matting (border-connected, near-neutral pixels)
  2. per-pixel colour classes (orange hair, violet hair, skin, cream, brown, line art)
  3. landmarks: face, eyes, mouth, neck, horns, wings, torso
  4. part masks; line art goes to the front-most neighbouring part
  5. occluded areas inpainted inside each part's shape prior (never where the
     source shows background)
  6. missing drawings generated: open mouth (interior, teeth, tongue), closed eyes
  7. a layered PSD named for See-through / PSD2Live (`front hair`, `irides-l`, …)

Character left/right follows See-through and PSD2Live: `-l` is the character's left,
which is on the viewer's right.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

from .audit import _background_mask
from .psd_writer import Layer, write_psd

REFERENCE_NAME = "REFERENCE source (delete before Cubism import)"


class DecompositionError(RuntimeError):
    """The art does not have the structure this decomposer needs (reported, not guessed)."""


# --------------------------------------------------------------------------- helpers


def _components(mask: np.ndarray) -> Tuple[np.ndarray, List[dict]]:
    labels, n = ndi.label(mask)
    out = []
    if n == 0:
        return labels, out
    idx = np.arange(1, n + 1)
    areas = ndi.sum(mask, labels, idx)
    coms = ndi.center_of_mass(mask, labels, idx)
    slices = ndi.find_objects(labels)
    for i, a, c, sl in zip(idx, areas, coms, slices):
        out.append({"id": int(i), "area": int(a), "cy": float(c[0]), "cx": float(c[1]), "y0": sl[0].start, "y1": sl[0].stop, "x0": sl[1].start, "x1": sl[1].stop})
    return labels, out


def _hull(mask: np.ndarray) -> np.ndarray:
    ys, xs = np.nonzero(mask)
    out = np.zeros(mask.shape, np.uint8)
    if len(xs) < 3:
        return out.astype(bool)
    pts = np.stack([xs, ys], 1).astype(np.int32)
    cv2.fillConvexPoly(out, cv2.convexHull(pts), 1)
    return out.astype(bool)


def _dilate(mask: np.ndarray, r: int) -> np.ndarray:
    if r <= 0:
        return mask
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    return cv2.dilate(mask.astype(np.uint8), k).astype(bool)


def _ellipse_mask(shape, cx, cy, ax, ay) -> np.ndarray:
    out = np.zeros(shape, np.uint8)
    cv2.ellipse(out, (int(round(cx)), int(round(cy))), (max(1, int(ax)), max(1, int(ay))), 0, 0, 360, 1, -1)
    return out.astype(bool)


def _inpaint(rgb: np.ndarray, known: np.ndarray, region: np.ndarray, radius: int = 6) -> np.ndarray:
    """Fill `region` pixels that are not `known` from the known pixels (OpenCV Telea).

    Pixels outside `region` that aren't known are pre-filled with the mean known colour so
    the inpainting doesn't pull colour from unrelated parts of the picture.
    """
    out = rgb.copy()
    todo = region & ~known
    if not todo.any() or not known.any():
        return out
    ys, xs = np.nonzero(region | known)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    pad = radius * 3
    y0, x0 = max(0, y0 - pad), max(0, x0 - pad)
    y1, x1 = min(rgb.shape[0], y1 + pad), min(rgb.shape[1], x1 + pad)
    crop = out[y0:y1, x0:x1].copy()
    k = known[y0:y1, x0:x1]
    t = todo[y0:y1, x0:x1]
    mean = crop[k].mean(0)
    crop[~k & ~t] = mean
    filled = cv2.inpaint(crop, t.astype(np.uint8) * 255, radius, cv2.INPAINT_TELEA)
    out[y0:y1, x0:x1][t] = filled[t]
    return out


# --------------------------------------------------------------------------- classes


@dataclass
class Classes:
    fg: np.ndarray
    line: np.ndarray
    hair: np.ndarray
    violet: np.ndarray
    skin: np.ndarray
    cream: np.ndarray
    brown: np.ndarray
    dark: np.ndarray  # any dark pixel (line art, lashes, pupils), regardless of thickness


def classify(rgb: np.ndarray) -> Classes:
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    h = hsv[..., 0] * 360 / 256
    s = hsv[..., 1] / 255
    v = hsv[..., 2] / 255
    fg = ~_background_mask(rgb.astype(np.float32))
    dark = (v < 0.45) & fg
    blobs = cv2.morphologyEx(dark.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)).astype(bool)
    line = dark & ~blobs
    orange = fg & (h >= 6) & (h <= 32) & (s > 0.42) & (v > 0.55)
    violet = fg & (h >= 255) & (h <= 345) & (s > 0.18) & (v > 0.3)
    skin = fg & (h >= 4) & (h <= 30) & (s > 0.12) & (s < 0.42) & (v > 0.82)
    cream = fg & (s < 0.22) & (v > 0.72) & ~skin
    brown = fg & (h <= 30) & (s > 0.3) & (v <= 0.72) & (v >= 0.3) & ~line
    # Deep hair shadows: the violet ombre's shadows are unambiguous; dark orange-brown hair
    # shadow is statistically identical to the brown vest here, so it is not claimed by colour.
    shadow = fg & (h >= 255) & (h <= 345) & (s > 0.15) & (v > 0.22) & ~line
    hair = orange | violet
    for _ in range(6):
        hair = hair | (cv2.dilate(hair.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & shadow)
    orange = hair & ~violet
    brown &= ~hair
    return Classes(fg, line, orange | violet, violet, skin, cream, brown, dark)


# --------------------------------------------------------------------------- landmarks


@dataclass
class Landmarks:
    face: np.ndarray  # visible face skin
    face_hull: np.ndarray
    head: np.ndarray  # face shape prior extended up under the bangs
    eye_white: Dict[str, np.ndarray]  # "l"/"r" → mask
    eye_box: Dict[str, Tuple[int, int, int, int]]  # x0, y0, x1, y1
    iris: Dict[str, tuple]  # side → cv2 ellipse ((cx, cy), (w, h), angle)
    mouth: np.ndarray
    neck: np.ndarray
    horns: Dict[str, np.ndarray]
    wings: Dict[str, np.ndarray]
    center_x: float
    eye_y: float
    chin_y: float
    notes: List[str] = field(default_factory=list)

    def summary(self) -> dict:
        def box(m):
            ys, xs = np.nonzero(m)
            return None if not len(xs) else [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]

        return {
            "face": box(self.face),
            "eyes": {k: list(v) for k, v in self.eye_box.items()},
            "iris": {k: [round(float(x), 1) for x in (*v[0], *v[1], v[2])] for k, v in self.iris.items()},
            "mouth": box(self.mouth),
            "neck": box(self.neck),
            "horns": {k: box(v) for k, v in self.horns.items()},
            "wings": {k: box(v) for k, v in self.wings.items()},
            "center_x": round(self.center_x, 1),
            "eye_y": round(self.eye_y, 1),
            "chin_y": round(self.chin_y, 1),
            "notes": self.notes,
        }


def _find_eyes(rgb, c: Classes, face_hull, center_x, chin_y, face_w):
    H, W = c.fg.shape
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    h, s, v = hsv[..., 0] * 360 / 256, hsv[..., 1] / 255, hsv[..., 2] / 255
    yy, xx = np.mgrid[0:H, 0:W]
    top = np.nonzero(face_hull.any(1))[0].min()
    zone = face_hull & (yy < top + 0.55 * (chin_y - top))
    bright = zone & (v > 0.9) & (s < 0.2)
    dark_near = _dilate((v < 0.5) & zone, 4)
    labels, comps = _components(bright & dark_near)
    r0 = 0.09 * face_w  # expected iris radius
    cands = [k for k in comps if 4 <= k["area"] <= (1.2 * r0) ** 2]
    white, box, ellipses, fits = {}, {}, {}, {}
    for side in ("l", "r"):
        group = [k for k in cands if (k["cx"] > center_x + 0.08 * face_w if side == "l" else k["cx"] < center_x - 0.08 * face_w)]
        if not group:
            raise DecompositionError(f"No eye catchlight found on the character's {'left' if side == 'l' else 'right'} side.")
        k = max(group, key=lambda g: g["area"])
        cx, cy = k["cx"], k["cy"]
        near = (xx - cx) ** 2 + (yy - cy) ** 2 < (1.7 * r0) ** 2
        iris_px = near & ~c.line & (((h >= 240) & (h <= 345) & (s > 0.1)) | (s > 0.42) | ((v < 0.6) & (s > 0.2)) | ((v > 0.88) & (s < 0.2) & _dilate(labels == k["id"], 2)))
        iris_px &= ~(c.skin & (s < 0.3) & ~((h >= 240) & (h <= 345)))
        # Orange hair crossing an orange-red iris differs in hue: hair ~14-32 deg, iris ~0-12 deg.
        hair_like = c.hair & ~c.violet & (h > 13)
        hl_, hc_ = _components(hair_like)
        for g in hc_:
            m_ = hl_ == g["id"]
            if (m_ & ~near).any():
                iris_px &= ~_dilate(m_, 1)
        il, ic = _components(iris_px)
        if not ic:
            raise DecompositionError(f"Could not measure the iris on side {side}.")
        main = min(ic, key=lambda g: (g["cx"] - cx) ** 2 + (g["cy"] - cy) ** 2 - 4 * g["area"])
        m = il == main["id"]
        pts = np.stack(np.nonzero(m)[::-1], 1).astype(np.float32)
        (ex, ey), (ew, eh), ang = cv2.fitEllipse(pts)
        ew, eh = float(np.clip(ew, 1.2 * r0, 3.0 * r0)), float(np.clip(eh, 1.4 * r0, 3.4 * r0))
        ellipses[side] = ((ex, ey), (ew, eh), ang)
        fits[side] = (abs(eh / max(ew, 1) - 1.3) + min(abs(ang), abs(180 - ang)) / 90, ew, eh)
    # Anime irises are upright and the same size: take the cleaner fit's size for both.
    best = min(fits.values(), key=lambda f: f[0])
    for side in ("l", "r"):
        (ex, ey), _, _ = ellipses[side]
        ew, eh = best[1] * 1.12, best[2] * 1.12  # the fit sees the interior; the dark rim is outside it
        ellipses[side] = ((ex, ey), (ew, eh), 0.0)
        bx0, bx1 = int(ex - 1.6 * ew), int(ex + 1.6 * ew)
        by0, by1 = int(ey - 0.95 * eh), int(ey + 0.75 * eh)
        box[side] = (bx0, by0, bx1, by1)
        inbox = np.zeros((H, W), bool)
        inbox[max(0, by0) : by1, max(0, bx0) : bx1] = True
        ell = np.zeros((H, W), np.uint8)
        cv2.ellipse(ell, ((ex, ey), (ew, eh), 0.0), 1, -1)
        sclera = inbox & (v > 0.8) & (s < 0.2) & ~ell.astype(bool) & ~c.skin & (np.abs(yy - ey) < 0.45 * eh)
        white[side] = sclera
    return white, box, ellipses


def find_landmarks(c: Classes, rgb: np.ndarray) -> Landmarks:
    H, W = c.fg.shape
    notes: List[str] = []

    # Face: the largest skin region near the horizontal centre, upper/middle of the frame.
    labels, comps = _components(c.skin)
    cands = [k for k in comps if 0.3 * W < k["cx"] < 0.7 * W and 0.2 * H < k["cy"] < 0.65 * H and k["area"] > 0.01 * H * W]
    if not cands:
        raise DecompositionError("No face found: expected a large skin-coloured region near the centre of the image.")
    face_c = max(cands, key=lambda k: k["area"])
    face = labels == face_c["id"]
    face_hull = _hull(face)
    center_x = face_c["cx"]
    chin_y = float(np.nonzero(face.any(1))[0].max())

    # Eyes: anchored on each eye's catchlight (a small bright blob inside a dark iris),
    # because anime eyes are mostly iris and their whites can be thin slivers.
    face_cols = np.nonzero(face_hull.any(0))[0]
    face_full_w = float(np.ptp(face_cols))
    eye_white, eye_box, iris_ellipse = _find_eyes(rgb, c, face_hull, center_x, chin_y, face_full_w)
    eye_y = float(np.mean([e[0][1] for e in iris_ellipse.values()]))

    # Head shape prior: the visible face hull plus an ellipse reaching up under the bangs.
    face_w = face_full_w / 2
    head = face_hull | _ellipse_mask((H, W), center_x, eye_y, face_w * 1.02, (chin_y - eye_y) * 1.25)
    head &= np.arange(H)[:, None] <= chin_y

    # Mouth: line art in the lower face, centred, below the eyes.
    mouth_zone = face_hull & (np.arange(H)[:, None] > eye_y + 0.45 * (chin_y - eye_y)) & (np.arange(H)[:, None] < chin_y - 0.08 * (chin_y - eye_y))
    mouth_zone &= np.abs(np.arange(W)[None, :] - center_x) < 0.35 * face_w
    ml, mcomps = _components(c.line & mouth_zone)
    if not mcomps:
        raise DecompositionError("No mouth line found in the lower face.")
    mk = max(mcomps, key=lambda k: k["area"])
    mouth = ml == mk["id"]
    for k in mcomps:
        if k is not mk and k["area"] > 0.2 * mk["area"] and abs(k["cy"] - mk["cy"]) < 12:
            mouth |= ml == k["id"]

    # Neck: the strip under the chin between the hair strands (often shadowed or covered by
    # a choker rather than skin-coloured), down to where the collar starts.
    yy, xx = np.mgrid[0:H, 0:W]
    span = chin_y - eye_y
    neck_zone = (yy > chin_y - 0.18 * span) & (yy < chin_y + 0.32 * span) & (np.abs(xx - center_x) < 0.42 * face_w)
    neck = neck_zone & c.fg & ~c.hair & ~face & ~(c.cream & (yy > chin_y + 0.12 * span))
    nl, ncomps = _components(neck)
    if ncomps:
        keep = max(ncomps, key=lambda k: k["area"])
        neck = nl == keep["id"]
    else:
        notes.append("No neck found under the chin.")

    # Horns: cream regions above the eyes, beside the head.
    hl, hcomps = _components(c.cream & (np.arange(H)[:, None] < eye_y) & ~face_hull)
    horns = {"l": np.zeros((H, W), bool), "r": np.zeros((H, W), bool)}
    for k in hcomps:
        if k["area"] > 0.0015 * H * W and abs(k["cx"] - center_x) > 0.25 * face_w and k["cy"] < eye_y - 0.3 * (chin_y - eye_y):
            horns["l" if k["cx"] > center_x else "r"] |= hl == k["id"]
    for side, m in horns.items():
        if m.any():
            # violet tips and fine lines just around the cream body
            x0, y0, x1, y1 = _bbox(m)
            pad = int(0.25 * max(x1 - x0, y1 - y0))
            zone = np.zeros_like(m)
            zone[max(0, y0 - pad) : y1, max(0, x0 - pad // 2) : x1 + pad // 2] = True
            tip = c.violet & zone & (np.arange(H)[:, None] < y0 + 0.6 * (y1 - y0))
            tl, tc = _components(tip)
            for g in tc:
                tm = tl == g["id"]
                if (tm & _dilate(m, 3)).any():
                    m = m | tm
            horns[side] = m
        else:
            notes.append(f"No horn found on side {side}.")

    # Wings: bright, low-saturation regions far to the sides, at shoulder height.
    wl2, wc = _components((c.cream | c.skin) & ~head & ~face_hull)
    wings = {"l": np.zeros((H, W), bool), "r": np.zeros((H, W), bool)}
    sat = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL)[..., 1].astype(np.float32) / 255
    for k in wc:
        if k["area"] < 30:
            continue
        # Wing membranes are near-neutral (~0.09 saturation here); sleeve/blouse cream is warmer (~0.2).
        if k["area"] > 200 and sat[wl2 == k["id"]].mean() > 0.15:
            continue
        far = (k["cx"] < center_x - 1.5 * face_w) or (k["cx"] > center_x + 1.5 * face_w)
        # Wings sit at shoulder height; sleeves and blouse below them are excluded.
        if far and eye_y < k["cy"] < chin_y + 1.0 * (chin_y - eye_y) and k["y1"] < chin_y + 1.5 * (chin_y - eye_y):
            wings["l" if k["cx"] > center_x else "r"] |= wl2 == k["id"]
    for side in ("l", "r"):
        if not wings[side].any():
            notes.append(f"No wing found on side {side}.")

    return Landmarks(face, face_hull, head, eye_white, eye_box, iris_ellipse, mouth, neck, horns, wings, center_x, eye_y, chin_y, notes)


def _bbox(m: np.ndarray) -> Tuple[int, int, int, int]:
    ys, xs = np.nonzero(m)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


# --------------------------------------------------------------------------- parts


# Front (top) to back, after the hair groups (which are generated per character).
# Line art goes to the first part in the combined order that touches it.
BODY_ORDER = [
    "eyelash-l",
    "eyelash-r",
    "irides-l",
    "irides-r",
    "eyewhite-l",
    "eyewhite-r",
    "mouth close",
    "face",
    "headwear-l",
    "headwear-r",
    "topwear",
    "neck",
    "back hair",
    "wings-l",
    "wings-r",
]


@dataclass
class Decomposition:
    width: int
    height: int
    layers: Dict[str, np.ndarray]  # canvas-sized RGBA
    order: List[str]  # top → bottom (including generated layers)
    generated: List[str]
    inpainted_fraction: Dict[str, float]
    landmarks: dict
    notes: List[str]
    reference: Optional[np.ndarray] = None  # source RGBA at canvas size


def _part_masks(c: Classes, lm: Landmarks, rgb: np.ndarray) -> Tuple[Dict[str, np.ndarray], List[str]]:
    H, W = c.fg.shape
    yy = np.arange(H)[:, None]
    xx = np.arange(W)[None, :]
    parts: Dict[str, np.ndarray] = {}

    # Eyes. A hair lock crossing an eye is hair that connects to hair outside the eye box;
    # hair-coloured pixels enclosed in the iris (e.g. a violet iris) belong to the iris.
    hl, hcomps = _components(c.hair)
    eye_core: Dict[str, np.ndarray] = {}
    for side in ("l", "r"):
        x0, y0, x1, y1 = lm.eye_box[side]
        box = np.zeros((H, W), bool)
        box[max(0, y0) : y1, max(0, x0) : x1] = True
        (ex, ey), (ew, eh), ang = lm.iris[side]
        ell = np.zeros((H, W), np.uint8)
        cv2.ellipse(ell, ((ex, ey), (ew, eh), ang), 1, -1)
        ell = ell.astype(bool)
        lock = np.zeros((H, W), bool)
        for k in hcomps:
            m = hl == k["id"]
            if (m & ell).any() and (m & ~box).any():
                lock |= m & box
        lock = _dilate(lock, 1) & (c.hair | c.line)
        # Lashes live in a band along the eye opening's edge (upper lid line, thin lower lash).
        outer = _ellipse_mask((H, W), ex, ey + 0.04 * eh, 1.55 * ew, 0.78 * eh)
        inner = _ellipse_mask((H, W), ex, ey + 0.04 * eh, 1.05 * ew, 0.36 * eh)
        band = outer & ~inner
        lash = box & band & ~lock & ((c.dark & (yy < ey)) | (c.line & (yy >= ey + 0.25 * eh)))
        lash &= ~ell | (yy < ey - 0.42 * eh)
        eye_core[side] = (ell | inner) & ~lock
        iris = ell & box & ~lock & ~lash & ~(c.skin & ~c.violet & (np.abs(yy - ey) > 0.3 * eh))
        parts[f"irides-{side}"] = iris
        parts[f"eyewhite-{side}"] = lm.eye_white[side] & ~iris & ~lock
        parts[f"eyelash-{side}"] = lash

    eye_any = np.zeros((H, W), bool)
    for side in ("l", "r"):
        eye_any |= parts[f"irides-{side}"] | parts[f"eyewhite-{side}"] | parts[f"eyelash-{side}"]

    parts["mouth close"] = lm.mouth

    # Hair. Line art splits hair into lock-shaped connected regions; those are the unit of
    # assignment, so layer borders follow the drawing instead of straight cuts.
    hair = c.hair & ~eye_any
    for core in eye_core.values():
        hair &= ~core  # enclosed eye pixels are never bangs (the crossing lock was excluded from the core)
    span = lm.chin_y - lm.eye_y
    face_half = np.ptp(np.nonzero(lm.face_hull.any(0))[0]) / 2
    # Head silhouette including the crown: tall upper half-ellipse, face hull below.
    crown = _ellipse_mask((H, W), lm.center_x, lm.eye_y, 1.05 * face_half, 1.9 * span) & (yy <= lm.eye_y)
    head = crown | lm.face_hull
    hl, hcomps = _components(hair)
    sat = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL)[..., 1].astype(np.float32) / 255
    bangs = np.zeros((H, W), bool)
    back = np.zeros((H, W), bool)
    strand_comps = []
    for k in hcomps:
        m = hl == k["id"]
        if k["cy"] > lm.eye_y and (m & c.violet).sum() < 0.5 * k["area"] and sat[m].mean() < 0.52:
            # Measured on this art: orange hair locks average ~0.58 saturation; lit vest, bow and
            # choker patches that fall in the hair colour range average 0.44-0.49.
            continue
        inside = (m & (head | _dilate(lm.face_hull, 3))).sum() / k["area"]
        if inside >= 0.5:
            bangs |= m & head
            back |= m & ~head & (yy < lm.eye_y)
            bangs |= m & ~head & (yy >= lm.eye_y)
        elif k["cy"] > lm.eye_y + 0.2 * span and not (m & crown).any():
            strand_comps.append((k, m))
        else:
            back |= m
    # Ahoge: hair above the crown, near the centre line.
    bangs |= hair & ~crown & (yy < lm.eye_y - 1.6 * span) & (np.abs(xx - lm.center_x) < 0.5 * face_half)
    back &= ~bangs
    parts["front hair"] = bangs
    parts["back hair"] = back
    # Side strands: cluster lock components per side into up to three pieces (inner → outer).
    hair_order = ["front hair"]
    total = max(1, sum(k["area"] for k, _ in strand_comps))
    for side, sign in (("l", 1), ("r", -1)):
        comps = [(k, m) for k, m in strand_comps if (k["cx"] - lm.center_x) * sign > 0]
        if not comps:
            continue
        dists = np.array([abs(k["cx"] - lm.center_x) for k, _ in comps])
        weights = np.array([k["area"] for k, _ in comps], float)
        n_pieces = 3 if weights.sum() > 0.25 * total else 2
        # Area-weighted quantiles of distance from the centre line give inner/middle/outer locks.
        edges = np.quantile(np.repeat(dists, (weights / weights.max() * 20).astype(int) + 1), np.linspace(0, 1, n_pieces + 1))
        bucket = np.clip(np.searchsorted(edges[1:-1], dists, side="right"), 0, n_pieces - 1)
        for i in range(n_pieces):
            m = np.zeros((H, W), bool)
            for (k, cm), b in zip(comps, bucket):
                if b == i:
                    m |= cm
            if m.any():
                name = f"front hair {i + 2}-{side}"
                parts[name] = m
                hair_order.append(name)

    parts["face"] = lm.face
    for side in ("l", "r"):
        parts[f"headwear-{side}"] = lm.horns[side]
        parts[f"wings-{side}"] = lm.wings[side]

    # Neck: skin below the chin plus the choker band painted on it.
    neck = lm.neck.copy()
    if neck.any():
        x0, y0, x1, y1 = _bbox(neck)
        band = np.zeros((H, W), bool)
        band[y0:y1, x0:x1] = True
        neck |= band & _hull(neck) & ~c.hair & (c.brown | c.skin)
    parts["neck"] = neck

    # Torso: everything else in the lower body.
    taken = np.zeros((H, W), bool)
    for m in parts.values():
        taken |= m
    torso = c.fg & ~taken & ~c.line & (yy > lm.chin_y)
    parts["topwear"] = torso

    order = hair_order + [n for n in BODY_ORDER if n in parts]
    # Line art → front-most touching part, ring by ring.
    line_left = c.line & ~taken
    for r in (1, 2, 3, 5, 8):
        for name in order:
            grow = _dilate(parts[name], r) & line_left
            if grow.any():
                parts[name] = parts[name] | grow
                line_left &= ~grow
    # Remaining unassigned foreground (antialiasing, tiny highlights) → nearest part.
    rest = c.fg.copy()
    for m in parts.values():
        rest &= ~m
    if rest.any():
        owner = np.zeros((H, W), np.int32)
        names = list(parts)
        for i, n in enumerate(names, start=1):
            owner[parts[n]] = i
        _, (iy, ix) = ndi.distance_transform_edt(owner == 0, return_indices=True)
        nearest = owner[iy, ix]
        for i, n in enumerate(names, start=1):
            parts[n] = parts[n] | (rest & (nearest == i))
    _despeckle(parts, order, min_area=max(24, int(4e-5 * H * W)))
    return parts, order


# Area parts that may lose small fragments; fine features (eyes, mouth, lashes) are never despeckled.
DESPECKLE = ("front hair", "back hair", "face", "topwear", "neck", "wings-l", "wings-r", "headwear-l", "headwear-r")


def _despeckle(parts: Dict[str, np.ndarray], order: List[str], min_area: int) -> None:
    """Give each tiny fragment of a part to the neighbouring part that surrounds it most.

    Pixel-wise assignment leaves anti-aliasing and line-art crumbs scattered across layers;
    an auto-rigger would turn each into its own micro-mesh.
    """
    H, W = next(iter(parts.values())).shape
    owner = np.zeros((H, W), np.int32)
    for i, n in enumerate(order, start=1):
        owner[parts[n] & (owner == 0)] = i
    for _ in range(2):
        changed = False
        for i, n in enumerate(order, start=1):
            if not n.startswith(DESPECKLE):
                continue
            labels, num = ndi.label(owner == i)
            if num <= 1:
                continue
            sizes = ndi.sum(np.ones((H, W)), labels, range(1, num + 1))
            largest = int(np.argmax(sizes)) + 1
            for lab in np.nonzero(sizes < min_area)[0] + 1:
                if lab == largest:
                    continue
                m = labels == lab
                ring = _dilate(m, 2) & ~m
                neighbours = owner[ring]
                neighbours = neighbours[(neighbours != i) & (neighbours != 0)]
                if neighbours.size:
                    owner[m] = np.bincount(neighbours).argmax()
                    changed = True
        if not changed:
            break
    for i, n in enumerate(order, start=1):
        parts[n] = owner == i


def _shape_priors(parts: Dict[str, np.ndarray], order: List[str], c: Classes, lm: Landmarks) -> Dict[str, np.ndarray]:
    """Where each part should exist even though something in front hides it."""
    H, W = c.fg.shape
    yy = np.arange(H)[:, None]
    covered_by: Dict[str, np.ndarray] = {}
    above = np.zeros((H, W), bool)
    for name in order:
        covered_by[name] = above.copy()
        above |= parts[name]

    priors: Dict[str, np.ndarray] = {}
    priors["face"] = lm.head & (covered_by["face"] | parts["face"])
    for side in ("l", "r"):
        e = np.zeros((H, W), np.uint8)
        cv2.ellipse(e, lm.iris[side], 1, -1)
        priors[f"irides-{side}"] = e.astype(bool) | parts[f"irides-{side}"]
        # The eye white is also the rig's clip mask for the iris, so it must match the real eye
        # opening: visible sclera + visible iris, filled under the lashes, never over visible skin.
        opening = _hull(parts[f"eyewhite-{side}"] | parts[f"irides-{side}"])
        priors[f"eyewhite-{side}"] = opening & ~(parts["face"] & ~covered_by[f"eyewhite-{side}"])
    if parts["neck"].any():
        x0, y0, x1, y1 = _bbox(parts["neck"])
        up = np.zeros((H, W), bool)
        up[int(lm.chin_y - 0.25 * (lm.chin_y - lm.eye_y)) : y1, x0:x1] = True
        priors["neck"] = (_hull(parts["neck"]) | (up & _hull(parts["neck"] | (up & lm.face_hull)))) & (covered_by["neck"] | parts["neck"])
    back_shape = _hull(parts["back hair"] | (lm.head & (yy < lm.chin_y)))
    priors["back hair"] = back_shape & (covered_by["back hair"] | parts["back hair"]) & (yy < lm.chin_y + 0.3 * (lm.chin_y - lm.eye_y))
    priors["topwear"] = _hull(parts["topwear"]) & (covered_by["topwear"] | parts["topwear"])
    for side in ("l", "r"):
        w = parts[f"wings-{side}"]
        if w.any():
            # Extend the wing root under the hair and body in front of it, toward the body.
            behind_hair = np.zeros((H, W), bool)
            for n in order:
                if n.startswith("front hair") or n == "back hair":
                    behind_hair |= parts[n]
            priors[f"wings-{side}"] = w | (_dilate(w, 12) & behind_hair)
        h = parts[f"headwear-{side}"]
        if h.any():
            priors[f"headwear-{side}"] = _hull(h | (_dilate(h, 18) & covered_by[f"headwear-{side}"])) & (covered_by[f"headwear-{side}"] | h)
    return priors


# --------------------------------------------------------------------------- generated parts


def _downsample(img: np.ndarray, size: Tuple[int, int]) -> np.ndarray:
    """Shrink a supersampled drawing. Box filter for alpha (no ringing → no stray faint pixels);
    colour is taken where the drawing is opaque so edges don't darken toward black."""
    a = np.asarray(Image.fromarray(np.ascontiguousarray(img[..., 3]), "L").resize(size, Image.BOX)).copy()
    pre = img[..., :3].astype(np.float32) * (img[..., 3:4] / 255.0)
    pre_small = np.stack([np.asarray(Image.fromarray(pre[..., i]).resize(size, Image.BOX)) for i in range(3)], -1)
    rgb = np.where(a[..., None] > 0, pre_small / np.maximum(a[..., None] / 255.0, 1e-6), 0)
    a[a < 8] = 0
    return np.dstack([np.clip(rgb, 0, 255).astype(np.uint8), a])


def _draw_open_mouth(H: int, W: int, mouth: np.ndarray, line_rgb, skin_rgb) -> np.ndarray:
    """A happy open mouth (interior, upper teeth, tongue) fitted to the closed smile line."""
    x0, y0, x1, y1 = _bbox(mouth)
    w = x1 - x0
    cx = (x0 + x1) / 2
    top = (y0 + y1) / 2
    depth = max(6, 0.55 * w)
    S = 4  # supersample for smooth edges
    canvas = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    a = np.zeros((H * S, W * S), np.uint8)
    poly = []
    for t in np.linspace(0, 1, 40):  # upper edge: gentle smile curve
        poly.append(((x0 + t * w) * S, (top - 0.08 * w * np.sin(np.pi * t) * -1) * S))
    for t in np.linspace(1, 0, 40):  # lower edge: deep D shape
        poly.append(((x0 + t * w) * S, (top + depth * np.sin(np.pi * t) ** 0.8) * S))
    pts = np.array(poly, np.int32)
    interior = np.zeros_like(a)
    cv2.fillPoly(interior, [pts], 1)
    img = np.zeros((H * S, W * S, 4), np.uint8)
    img[interior > 0] = (122, 40, 54, 255)
    # tongue
    tongue = np.zeros_like(a)
    cv2.ellipse(tongue, (int(cx * S), int((top + depth * 0.95) * S)), (int(0.33 * w * S), int(0.42 * depth * S)), 0, 0, 360, 1, -1)
    img[(tongue > 0) & (interior > 0)] = (230, 120, 128, 255)
    # upper teeth band
    teeth = np.zeros_like(a)
    tp = [((x0 + t * w) * S, (top + 0.02 * w) * S) for t in np.linspace(0.12, 0.88, 30)]
    tp += [((x0 + t * w) * S, (top + 0.2 * depth) * S) for t in np.linspace(0.88, 0.12, 30)]
    cv2.fillPoly(teeth, [np.array(tp, np.int32)], 1)
    img[(teeth > 0) & (interior > 0)] = (255, 252, 248, 255)
    # outline in the art's line colour
    outline = np.zeros_like(a)
    cv2.polylines(outline, [pts], True, 1, thickness=max(2, int(0.035 * w * S)), lineType=cv2.LINE_AA)
    img[outline > 0] = (*line_rgb, 255)
    return _downsample(img, (W, H))


def _draw_closed_eye(H: int, W: int, box: Tuple[int, int, int, int], line_rgb, side: str) -> np.ndarray:
    """A relaxed closed eye: a soft downward arc across the eye opening, outer corner flicked."""
    x0, y0, x1, y1 = box
    x0, x1 = x0 + 0.12 * (x1 - x0), x1 - 0.12 * (x1 - x0)
    w = x1 - x0
    y = y0 + 0.6 * (y1 - y0)
    S = 4
    a = np.zeros((H * S, W * S), np.uint8)
    pts = np.array([((x0 + t * w) * S, (y + 0.16 * w * np.sin(np.pi * t)) * S) for t in np.linspace(-0.04, 1.04, 50)], np.int32)
    cv2.polylines(a, [pts], False, 255, thickness=max(3, int(0.07 * w * S)), lineType=cv2.LINE_AA)
    outer_x = x1 if side == "l" else x0
    flick = np.array([(outer_x * S, y * S), ((outer_x + (0.12 if side == "l" else -0.12) * w) * S, (y - 0.1 * w) * S)], np.int32)
    cv2.polylines(a, [flick], False, 255, thickness=max(2, int(0.05 * w * S)), lineType=cv2.LINE_AA)
    img = np.zeros((H * S, W * S, 4), np.uint8)
    img[..., :3] = line_rgb
    img[..., 3] = a
    return _downsample(img, (W, H))


def _resize_rgba(img: np.ndarray, size: Tuple[int, int]) -> np.ndarray:
    """Colour with Lanczos (sharp); alpha with bilinear, because Lanczos rings on hard alpha
    edges and leaves faint isolated pixels around every shape.

    Transparent pixels first take the colour of the nearest opaque pixel of the same layer
    ("alpha bleeding"): otherwise the resampling filter mixes whatever colour sat under the
    transparent area (the neighbouring part in the source) into the layer's edge."""
    from .matting import _nearest

    src = img[..., :3]
    if (img[..., 3] > 0).any() and (img[..., 3] == 0).any():
        src = _nearest(src, img[..., 3] > 0)
    rgb = np.asarray(Image.fromarray(np.ascontiguousarray(src), "RGB").resize(size, Image.LANCZOS))
    a = np.asarray(Image.fromarray(np.ascontiguousarray(img[..., 3]), "L").resize(size, Image.BILINEAR)).copy()
    a[a < 8] = 0
    return np.dstack([rgb, a])


# --------------------------------------------------------------------------- main


def procedural_states(H: int, W: int, lm: Landmarks, line_rgb, skin_rgb) -> Dict[str, np.ndarray]:
    """Built-in expression states: drawn open mouth and closed-eye arcs."""
    states = {"mouth open": _draw_open_mouth(H, W, lm.mouth, line_rgb, skin_rgb)}
    for side in ("l", "r"):
        states[f"eye close-{side}"] = _draw_closed_eye(H, W, lm.eye_box[side], line_rgb, side)
    return states


Inpaint = Callable[[np.ndarray, np.ndarray, np.ndarray], np.ndarray]
StateGenerator = Callable[..., Dict[str, np.ndarray]]


def decompose(source: Path, scale: int = 2, inpaint: Optional[Inpaint] = None, states: Optional[StateGenerator] = None, matte: bool = True) -> Decomposition:
    """`inpaint(rgb, known, region) -> rgb` and `states(H, W, lm, line_rgb, skin_rgb)` are
    swappable (see providers.py); the defaults are OpenCV Telea and `procedural_states`."""
    inpaint = inpaint or _inpaint
    states = states or procedural_states
    rgb = np.asarray(Image.open(source).convert("RGB")).copy()
    c = classify(rgb)
    lm = find_landmarks(c, rgb)
    parts, depth = _part_masks(c, lm, rgb)
    priors = _shape_priors(parts, depth, c, lm)
    H, W = c.fg.shape

    layers: Dict[str, np.ndarray] = {}
    inpainted: Dict[str, float] = {}
    under_features = np.zeros((H, W), bool)
    for side in ("l", "r"):
        x0, y0, x1, y1 = lm.eye_box[side]
        under_features[max(0, y0) : y1, max(0, x0) : x1] = True
    under_features |= _dilate(lm.mouth, 6)
    for name in depth:
        vis = parts[name]
        if not vis.any() and not name.startswith("eyewhite"):
            continue
        region = priors.get(name, vis) | vis
        if name == "face":
            # Skin under the eyes and mouth is re-filled from clean surrounding skin, so nothing
            # of the old eyes shows through when she blinks or opens her mouth.
            hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL)
            clean = (hsv[..., 2] > 0.88 * 255) & (hsv[..., 1] < 0.32 * 255)
            vis_all = vis
            vis = vis & ~under_features & clean
            colors = inpaint(rgb, vis, region)
            soft = cv2.GaussianBlur(colors, (0, 0), 6)
            refill = region & ~vis_all | (under_features & region)
            colors[refill] = soft[refill]
            colors[vis_all & ~under_features] = rgb[vis_all & ~under_features]
            out = np.zeros((H, W, 4), np.uint8)
            out[..., :3] = colors
            out[..., 3] = np.where(region, 255, 0)
            layers[name] = out
            inpainted[name] = round(float((region & ~vis_all).sum()) / float(region.sum()), 3)
            continue
        if name.startswith("eyewhite"):
            colors = rgb.copy()
            sclera = rgb[parts[name]] if parts[name].sum() > 20 else np.array([[250, 244, 240]])
            colors[region & ~vis] = np.median(sclera, 0).astype(np.uint8)
        else:
            colors = inpaint(rgb, vis, region) if (region & ~vis).any() else rgb
        out = np.zeros((H, W, 4), np.uint8)
        out[..., :3] = colors
        out[..., 3] = np.where(region, 255, 0)
        layers[name] = out
        inpainted[name] = round(float((region & ~vis).sum()) / float(region.sum()), 3)

    if matte:
        # Soft, colour-unmixed edges wherever a part borders something behind it (matting.py).
        from .matting import soft_layers

        owner = np.full((H, W), -1, np.int32)
        for i, name in reversed(list(enumerate(depth))):
            owner[parts[name]] = i
        mat = soft_layers(rgb, owner, depth)
        for name in depth:
            if name not in layers:
                continue
            m = mat[name]
            changed = m["alpha"] != parts[name].astype(np.float32)
            full = priors.get(name, parts[name]) | parts[name]
            # Only the outer boundary of the layer's full extent is matted: its reconstructed
            # area, and anything enclosed by it, stays opaque.
            changed &= ~ndi.binary_erosion(full) & ~(full & ~parts[name])
            layers[name][..., 3][changed] = np.round(m["alpha"][changed] * 255).astype(np.uint8)
            layers[name][..., :3][changed] = np.clip(m["rgb"][changed], 0, 255).astype(np.uint8)
            # Purely soft crumbs (no opaque pixel) left by the matting are dropped.
            a = layers[name][..., 3]
            lab, n = ndi.label(a > 0)
            if n:
                idx = np.arange(1, n + 1)
                size = ndi.sum(np.ones_like(a), lab, idx)
                peak = ndi.maximum(a, lab, idx)
                crumbs = idx[(size < 12) & (peak < 255)]
                a[np.isin(lab, crumbs)] = 0

    line_rgb = tuple(int(x) for x in np.median(rgb[c.line & lm.face_hull], 0)) if (c.line & lm.face_hull).any() else (80, 30, 25)
    skin_rgb = tuple(int(x) for x in np.median(rgb[lm.face], 0))
    generated = list(GENERATED_STATES)
    made = states(H, W, lm, line_rgb, skin_rgb)
    missing = [n for n in generated if n not in made or made[n].shape != (H, W, 4)]
    if missing:
        raise DecompositionError(f"state generator did not produce canvas-sized {', '.join(missing)}")
    layers.update({n: made[n] for n in generated})

    hair_layers = [n for n in depth if n.startswith("front hair")]
    order = hair_layers + ["eye close-l", "eye close-r"] + [n for n in depth if n not in hair_layers and n != "mouth close"]
    order.insert(order.index("face"), "mouth close")
    order.insert(order.index("mouth close"), "mouth open")
    order = [n for n in order if n in layers]

    reference = np.dstack([rgb, np.full((H, W), 255, np.uint8)])
    if scale != 1:
        # Lanczos resampling, not AI super-resolution: it adds pixels, not detail.
        size = (W * scale, H * scale)
        layers = {k: _resize_rgba(v, size) for k, v in layers.items()}
        reference = _resize_rgba(reference, size)
        W, H = size

    return Decomposition(W, H, layers, order, generated, inpainted, lm.summary(), lm.notes, reference)


GENERATED_STATES = ("mouth open", "eye close-l", "eye close-r")


def write_decomposition(d: Decomposition, out_psd: Path, include_reference: bool = False) -> None:
    """Write the layers as a flat PSD with PSD2Live / See-through names.

    No reference layer by default: auto-riggers would try to rig a hidden full image too.
    """
    from .common import crop_to_content

    items = []
    for name in d.order:
        img, left, top = crop_to_content(d.layers[name])
        if img.size:
            items.append(Layer(name, img, left, top))
    if include_reference and d.reference is not None:
        ref = d.reference.copy()
        ref[..., 3] = 255
        items.append(Layer(REFERENCE_NAME, ref, 0, 0, visible=False))
    write_psd(out_psd, d.width, d.height, items)


def report(d: Decomposition) -> dict:
    return {
        "canvas": [d.width, d.height],
        "layers": d.order,
        "generated": d.generated,
        "inpainted_fraction": d.inpainted_fraction,
        "landmarks": d.landmarks,
        "notes": d.notes,
    }


def _palette(n: int) -> List[Tuple[int, int, int]]:
    import colorsys

    return [tuple(int(255 * x) for x in colorsys.hsv_to_rgb((i * 0.618) % 1, 0.85, 1)) for i in range(n)]


def preview(d: Decomposition, out_dir: Path, stem: str) -> List[Path]:
    """Ownership map (which layer shows each pixel) and a contact sheet of every layer."""
    from PIL import ImageDraw

    out_dir.mkdir(parents=True, exist_ok=True)
    names = [n for n in d.order if n not in GENERATED_STATES]
    cols = dict(zip(names, _palette(len(names))))
    src = d.reference[..., :3].astype(np.float32)
    own = np.zeros_like(src)
    hit = np.zeros(src.shape[:2], bool)
    for n in names:
        a = (d.layers[n][..., 3] > 127) & ~hit
        own[a] = cols[n]
        hit |= a
    im = Image.fromarray((src * 0.35 + own * 0.65).astype(np.uint8))
    dr = ImageDraw.Draw(im)
    for i, n in enumerate(names):
        y = 4 + i * 16 * max(1, d.height // 1024)
        dr.rectangle([4, y, 16, y + 12], fill=cols[n])
        dr.text((20, y), n, fill=(255, 255, 255))
    p1 = out_dir / f"{stem}_ownership.png"
    im.save(p1)

    T, cols_n = 220, 6
    rows = (len(d.order) + cols_n - 1) // cols_n
    sheet = Image.new("RGB", (cols_n * T, rows * (T + 18)), (255, 255, 255))
    chk = (np.indices((T, T)).sum(0) // 10 % 2 * 40 + 200).astype(np.uint8)
    chk = Image.fromarray(np.stack([chk] * 3, -1))
    dr = ImageDraw.Draw(sheet)
    for i, n in enumerate(d.order):
        L = Image.fromarray(d.layers[n], "RGBA").resize((T, T), Image.LANCZOS)
        tile = chk.copy()
        tile.paste(L, (0, 0), L)
        x, y = i % cols_n * T, i // cols_n * (T + 18)
        sheet.paste(tile, (x, y))
        tag = "generated" if n in d.generated else f"inpainted {d.inpainted_fraction.get(n, 0) * 100:.0f}%"
        dr.text((x + 3, y + T + 3), f"{n} ({tag})", fill=(0, 0, 0))
    p2 = out_dir / f"{stem}_layers.png"
    sheet.save(p2)
    return [p1, p2]
