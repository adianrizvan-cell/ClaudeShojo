"""Separately drawn parts → rig layers (in each drawing's own pixel coordinates).

The parts were drawn one per image, on white (wings on a baked-in checkerboard), with
both sides of paired parts in one picture. This module cuts them out (cutout.py), splits
pairs into the character's left/right, splits each open eye into eye white / iris / lashes
(eyes.py) and separates the neck from the clothing. Placement on the model canvas is
`align.py`'s job.

Sides: "-l" is the character's own left, i.e. the viewer's right (larger x).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

from .cutout import cutout
from .eyes import split_eye

# file stem → how to cut it out and what it becomes
SPECS: Dict[str, dict] = {
    # hair has no white of its own: any near-white sliver trapped between strands is paper
    "front_hair": {"mode": "solid", "layers": ["front hair"], "pockets": {"pocket_area": 10, "pocket_tol": 22}},
    "eyebrows": {"mode": "solid", "split": "lr", "layers": ["eyebrow-l", "eyebrow-r"]},
    "eyes_closed": {"mode": "overlay", "split": "lr", "layers": ["eye close-l", "eye close-r"]},
    "eyes_open": {"mode": "overlay", "split": "eyes", "layers": ["eyelash-l", "eyelash-r", "irides-l", "irides-r", "eyewhite-l", "eyewhite-r"]},
    "mouth_open": {"mode": "overlay", "layers": ["mouth open"]},
    "mouth_closed": {"mode": "overlay", "layers": ["mouth close"]},
    "face": {"mode": "solid", "layers": ["face"]},
    "horns": {"mode": "solid", "split": "lr", "layers": ["headwear-l", "headwear-r"]},
    "body": {"mode": "solid", "split": "neck", "layers": ["neck", "topwear"]},
    "back_hair": {"mode": "solid", "layers": ["back hair"], "pockets": {"pocket_area": 10, "pocket_tol": 22}},
    "wings": {"mode": "solid", "background": "checker", "split": "lr", "layers": ["wings-l", "wings-r"]},
}


@dataclass
class Piece:
    name: str
    rgba: np.ndarray  # in the source drawing's coordinates
    source: str  # file stem
    meta: dict = field(default_factory=dict)


def load_rgb(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"))


def lr_split_column(alpha: np.ndarray) -> int:
    """The emptiest column in the middle third: the gap between a left and a right part."""
    cols = alpha.astype(np.float32).sum(0)
    W = len(cols)
    lo, hi = W // 3, 2 * W // 3
    return lo + int(np.argmin(cols[lo:hi]))


def split_lr(rgba: np.ndarray) -> Tuple[np.ndarray, np.ndarray, int]:
    """(character-left = viewer's right, character-right = viewer's left, split column)."""
    x = lr_split_column(rgba[..., 3])
    left, right = rgba.copy(), rgba.copy()
    left[:, :x] = 0
    right[:, x:] = 0
    return left, right, x


def split_neck(rgba: np.ndarray, widen: float = 1.12) -> Tuple[np.ndarray, np.ndarray, int]:
    """Neck = the narrow column at the top of the body drawing, down to where it widens
    into the collar/choker."""
    solid = rgba[..., 3] > 128
    rows = np.nonzero(solid.any(1))[0]
    top = rows.min()
    widths = np.array([np.ptp(np.nonzero(solid[y])[0]) if solid[y].any() else 0 for y in range(rgba.shape[0])])
    neck_w = np.median(widths[top : top + max(8, (rows.max() - top) // 8)])
    y = top
    while y < rows.max() and widths[y] <= widen * neck_w:
        y += 1
    neck, rest = rgba.copy(), rgba.copy()
    neck[y:] = 0
    rest[:y] = 0
    return neck, rest, int(y)


def build_pieces(raw_dir: Path, only: Optional[List[str]] = None) -> Tuple[Dict[str, Piece], List[str]]:
    pieces: Dict[str, Piece] = {}
    notes: List[str] = []
    for stem, spec in SPECS.items():
        if only and stem not in only:
            continue
        path = raw_dir / f"{stem}.jpg"
        if not path.exists():
            alt = [p for p in raw_dir.glob(f"{stem}.*")]
            if not alt:
                notes.append(f"missing drawing: {stem}")
                continue
            path = alt[0]
        rgb = load_rgb(path)
        cut = cutout(rgb, spec["mode"], spec.get("background", "white"), **spec.get("pockets", {}))
        notes += [f"{stem}: {n}" for n in cut.notes]
        split = spec.get("split")
        names = spec["layers"]
        if split is None:
            pieces[names[0]] = Piece(names[0], cut.rgba, stem)
        elif split == "lr":
            left, right, x = split_lr(cut.rgba)
            pieces[names[0]] = Piece(names[0], left, stem, {"split_x": x})
            pieces[names[1]] = Piece(names[1], right, stem, {"split_x": x})
        elif split == "neck":
            neck, rest, y = split_neck(cut.rgba)
            pieces[names[0]] = Piece(names[0], neck, stem, {"split_y": y})
            pieces[names[1]] = Piece(names[1], rest, stem, {"split_y": y})
        elif split == "eyes":
            x = lr_split_column(cut.rgba[..., 3])
            H, W = rgb.shape[:2]
            cols = np.arange(W)[None, :].repeat(H, 0)
            for side, region in (("l", cols >= x), ("r", cols < x)):
                e = split_eye(rgb, cut.rgba, region)
                meta = {"iris_ellipse": e.ellipse, "split_x": x}
                pieces[f"eyelash-{side}"] = Piece(f"eyelash-{side}", e.lash, stem, meta)
                pieces[f"irides-{side}"] = Piece(f"irides-{side}", e.iris, stem, {**meta, "clipped_by": f"eyewhite-{side}"})
                pieces[f"eyewhite-{side}"] = Piece(f"eyewhite-{side}", e.eyewhite, stem, meta)
                notes += [f"eye {side}: {n}" for n in e.notes]
        else:
            raise ValueError(split)
    return pieces, notes
