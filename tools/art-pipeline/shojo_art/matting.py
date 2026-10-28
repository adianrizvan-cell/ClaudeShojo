"""Soft layer edges from a flattened illustration: alpha estimation with colour unmixing.

In a flattened picture an edge pixel is a mix of the part in front and whatever lies
behind it: c = a·F + (1 − a)·B. Cutting with a hard 0/255 mask keeps those mixed pixels
at full opacity, so the layer carries a staircase edge and a fringe of the neighbour's
colour (the light outlines visible when hair locks move). Here F is taken from the
nearest pure interior pixel of the part, B from the nearest pure pixel of the neighbour,
and a is the projection of c onto the F–B segment. The layer gets colour F and alpha a,
so moving it reveals no foreign colour.

Only edges against something *behind* the part (or the background) become soft: where a
part is itself covered, its pixels are hidden and get reconstructed instead.
"""
from __future__ import annotations

from typing import Dict, List

import numpy as np
from scipy import ndimage as ndi


def _nearest(values: np.ndarray, known: np.ndarray) -> np.ndarray:
    """Every pixel takes the value of its nearest `known` pixel (exact Euclidean)."""
    if not known.any():
        return values.copy()
    _, (iy, ix) = ndi.distance_transform_edt(~known, return_indices=True)
    return values[iy, ix]


def unmix_alpha(c: np.ndarray, f: np.ndarray, b: np.ndarray, min_contrast: float = 18.0) -> np.ndarray:
    """Per-pixel alpha of c = a·f + (1−a)·b; NaN where f and b are too similar to tell."""
    d = f - b
    den = (d * d).sum(-1)
    a = ((c - b) * d).sum(-1) / np.maximum(den, 1e-6)
    a = np.clip(a, 0.0, 1.0)
    a[den < min_contrast**2] = np.nan
    return a


def soft_layers(rgb: np.ndarray, owner: np.ndarray, names: List[str], background: int = -1, band: int = 1) -> Dict[str, dict]:
    """Matte every part along its visible edges.

    `owner[y, x]` is the index (into `names`, front-most first) of the part visible at that
    pixel, or `background`. Returns name → {"rgb": unmixed colours, "alpha": float alpha of
    the *visible* part, "soft": mask of matted edge pixels}.
    """
    rgbf = rgb.astype(np.float32)
    bg = owner == background
    # Pure pixels: one pixel away from any boundary.
    pure = np.zeros(owner.shape, bool)
    for k in range(-1, len(names)):
        m = owner == k
        pure |= ndi.binary_erosion(m, iterations=band) if m.any() else m
    out: Dict[str, dict] = {}
    for i, name in enumerate(names):
        m = owner == i
        if not m.any():
            out[name] = {"rgb": rgbf.copy(), "alpha": np.zeros(owner.shape, np.float32), "soft": np.zeros(owner.shape, bool)}
            continue
        inner = m & pure
        if not inner.any():
            inner = m
        f = _nearest(rgbf, inner)
        # Neighbour behind: nearest pure pixel of the background or of a part further back.
        behind_known = pure & ((owner > i) | bg)
        ring = ndi.binary_dilation(m, iterations=band) & ~ndi.binary_erosion(m, iterations=band)
        alpha = m.astype(np.float32)
        soft = np.zeros(owner.shape, bool)
        if behind_known.any() and ring.any():
            b = _nearest(rgbf, behind_known)
            # Which side owns the ring pixel's neighbourhood: only edges against parts behind
            # (or background) are matted; edges against parts in front stay hard (hidden side).
            nb_owner = _nearest(owner.astype(np.int32), ~m & pure)
            against_behind = (nb_owner > i) | (nb_owner == background)
            sel = ring & against_behind
            a = unmix_alpha(rgbf[sel], f[sel], b[sel])
            hard = m[sel].astype(np.float32)
            a = np.where(np.isnan(a), hard, a)
            alpha[sel] = a
            soft = sel & (alpha > 0) & (alpha < 1)
        colours = rgbf.copy()
        colours[ring | m] = f[ring | m]  # unmixed colour on the edge, original inside
        colours[inner] = rgbf[inner]
        out[name] = {"rgb": colours, "alpha": alpha, "soft": soft}
    return out
