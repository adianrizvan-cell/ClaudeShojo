"""Cut separately drawn parts out of flat backgrounds (white, or a baked-in checkerboard).

Images exported without transparency still carry everything needed to recover it:

- **solid** parts (hair, face, body, horns, wings…): the background is the region
  connected to the image border whose colour matches the background model. Gaps in the
  outline narrower than `seal` px are closed first, so the flood can't leak into enclosed
  light areas (eye whites, highlights, a white blouse). Everything else is opaque, except a
  rim whose alpha comes from unmixing c = a·F + (1 − a)·B against the background.
- **overlay** parts (closed-eye lashes with blush, lid shading, the glow around an open
  mouth): the soft shading is meant to sit on the face, so alpha comes from the colour's
  distance to white ("colour to alpha"), boosted so strokes darker than `solid_at` are
  fully opaque. Areas enclosed by outlines (eye whites, mouth interior) stay opaque.

Composited over the original background, the result reproduces the input exactly.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np
from scipy import ndimage as ndi

from .matting import _nearest, unmix_alpha


@dataclass
class Cutout:
    rgba: np.ndarray  # uint8, straight (not premultiplied) alpha
    background: np.ndarray  # bool, pixels classified as pure background
    notes: list


def _border_seeds(mask: np.ndarray) -> np.ndarray:
    seeds = np.zeros_like(mask)
    seeds[0, :], seeds[-1, :], seeds[:, 0], seeds[:, -1] = mask[0, :], mask[-1, :], mask[:, 0], mask[:, -1]
    return seeds


def _flood_background(candidates: np.ndarray, seal: int) -> np.ndarray:
    """Border-connected background that can't squeeze through gaps narrower than ~2·seal px."""
    core = ndi.binary_erosion(candidates, iterations=seal, border_value=1) if seal else candidates
    reached = ndi.binary_propagation(_border_seeds(core), mask=core)
    # Grow back into the candidate pixels the erosion removed (geodesic reconstruction),
    # without crossing into regions the eroded flood never reached.
    if seal:
        reached = ndi.binary_propagation(reached, mask=candidates & ndi.binary_dilation(reached, iterations=seal + 1))
    return reached


def _most_foreground_neighbour(rgbf: np.ndarray, B: np.ndarray, inside: np.ndarray, radius: int = 2) -> np.ndarray:
    """For every pixel, the colour of the inside pixel within `radius` that differs most
    from the background: an edge pixel's own outline, not the fill further in."""
    H, W = inside.shape
    dist = np.sqrt(((rgbf - B) ** 2).sum(-1))
    q = np.where(inside, np.round(dist).astype(np.int64), -1)
    code = np.where(inside, q * (H * W) + np.arange(H * W).reshape(H, W), -1)
    best = ndi.maximum_filter(code, size=2 * radius + 1, mode="constant", cval=-1)
    out = rgbf.copy()
    ok = best >= 0
    flat = rgbf.reshape(-1, 3)
    out[ok] = flat[best[ok] % (H * W)]
    return out


def checker_candidates(rgb: np.ndarray, max_sat: int = 10, lo: int = 95, hi: int = 232) -> np.ndarray:
    """Pixels that look like a grey "transparency" checkerboard (neutral, mid/light grey)."""
    c = rgb.astype(np.int16)
    sat = c.max(-1) - c.min(-1)
    v = c.mean(-1)
    return (sat <= max_sat) & (v >= lo) & (v <= hi)


def cutout(rgb: np.ndarray, mode: str = "solid", background: str = "white", tol: float = 12.0, seal: int = 2, solid_at: float = 0.55, rim: int = 2,
           pocket_area: int = 150, min_island: int = 80, opaque: Optional[np.ndarray] = None, pocket_tol: Optional[float] = None) -> Cutout:
    """`opaque` (overlay mode): pixels known to be solid drawing, e.g. an eye's opening."""
    if mode not in ("solid", "overlay"):
        raise ValueError(mode)
    rgbf = rgb.astype(np.float32)
    H, W = rgb.shape[:2]
    notes = []
    border = np.concatenate([rgbf[:3].reshape(-1, 3), rgbf[-3:].reshape(-1, 3), rgbf[:, :3].reshape(-1, 3), rgbf[:, -3:].reshape(-1, 3)])
    if background == "checker":
        cand = checker_candidates(rgb)
        bgcol = None
    else:
        bgcol = np.median(border, 0)
        cand = np.abs(rgbf - bgcol).max(-1) <= tol
    bg = _flood_background(cand, seal)
    if not bg.any():
        raise ValueError("no background found along the image border")
    if mode == "solid" and background == "white" and pocket_area:
        # Background trapped inside the drawing (between hair strands, inside a curl): flat,
        # exactly background-coloured pockets. Small bright spots (highlights) are kept.
        flat_bg = (np.abs(rgbf - bgcol).max(-1) <= (tol / 2 if pocket_tol is None else pocket_tol)) & ~bg
        lab, n = ndi.label(flat_bg)
        if n:
            sizes = ndi.sum(np.ones_like(lab), lab, np.arange(1, n + 1))
            big = np.arange(1, n + 1)[sizes >= pocket_area]
            if len(big):
                pockets = np.isin(lab, big)
                bg = bg | pockets
                notes.append(f"{len(big)} enclosed background pocket(s) removed ({int(pockets.sum())} px)")
    # Background colour behind every pixel: the nearest pure background pixel (handles a
    # checkerboard or a slight gradient), or the uniform colour.
    pure_bg = ndi.binary_erosion(bg, iterations=1) if background == "checker" else bg
    B = _nearest(rgbf, pure_bg) if background == "checker" else np.broadcast_to(bgcol, rgbf.shape).astype(np.float32)

    inside = ~bg
    alpha = np.zeros((H, W), np.float32)
    colour = rgbf.copy()
    if mode == "solid":
        alpha[inside] = 1.0
        # Rim: the outermost pixels of the part and the background pixels touching it.
        band = ndi.binary_dilation(inside, iterations=1) & ~ndi.binary_erosion(inside, iterations=rim)
        F = _most_foreground_neighbour(rgbf, B, inside, radius=rim)
        a = unmix_alpha(rgbf[band], F[band], B[band], min_contrast=10.0)
        # Where part and background colours are too close to unmix, fall back to how far the
        # pixel is from the background colour.
        dist = np.abs(rgbf[band] - B[band]).max(-1)
        a = np.where(np.isnan(a), np.clip(dist / 48.0, 0, 1), a)
        # The two-colour model must explain the pixel; if it doesn't (the neighbour picked as
        # F lies across a checker seam, say), keep the pixel as drawn rather than trust it.
        recon = a[:, None] * F[band] + (1 - a[:, None]) * B[band]
        unexplained = np.abs(rgbf[band] - recon).max(-1) > 18
        a = np.where(unexplained, np.where(inside[band], 1.0, np.clip(dist / 48.0, 0, 1)), a)
        mixed = a < 0.98
        idx = np.nonzero(band)
        alpha[idx] = np.where(mixed, a, 1.0)
        # Only genuinely mixed pixels take the unmixed colour; opaque ones keep theirs.
        sel = tuple(i[mixed] for i in idx)
        colour[sel] = F[sel]
    else:
        if background == "checker":
            raise ValueError("overlay mode needs a plain background")
        # Colour to alpha against the background colour, boosted so strokes are opaque.
        a_min = np.max((B - rgbf) / np.maximum(B, 1.0), -1).clip(0, 1)
        a = np.minimum(1.0, a_min / solid_at)
        # Areas fenced in by opaque strokes (eye whites, the inside of an open mouth) are
        # part of the drawing, not shading: they stay opaque.
        passable = a < 0.5
        reach = _flood_background(passable, seal)
        enclosed = passable & ~reach
        if opaque is not None:
            enclosed |= opaque
        a = np.where(enclosed, 1.0, a)
        a[a < 0.03] = 0.0
        alpha = a
        safe = np.maximum(alpha, 1e-3)[..., None]
        colour = ((rgbf - (1 - alpha)[..., None] * B) / safe).clip(0, 255)
        colour[enclosed] = rgbf[enclosed]
        colour[alpha == 0] = 0
    rgba = np.dstack([np.clip(colour, 0, 255), np.clip(alpha * 255, 0, 255)]).round().astype(np.uint8)
    if min_island:
        # Isolated crumbs (JPEG ringing, checkerboard remnants) far from the drawing.
        lab, n = ndi.label(rgba[..., 3] > 0, structure=np.ones((3, 3)))
        if n:
            sizes = ndi.sum(np.ones_like(lab), lab, np.arange(1, n + 1))
            crumbs = np.arange(1, n + 1)[sizes < min_island]
            if len(crumbs):
                rgba[np.isin(lab, crumbs), 3] = 0
                notes.append(f"{len(crumbs)} stray speck(s) removed")
    rgba[rgba[..., 3] == 0, :3] = 0
    return Cutout(rgba, bg, notes)


def composite(rgba: np.ndarray, under) -> np.ndarray:
    """Straight-alpha RGBA over a colour or an RGB image (float32 RGB out)."""
    a = rgba[..., 3:4].astype(np.float32) / 255
    under = np.broadcast_to(np.asarray(under, np.float32), rgba[..., :3].shape)
    return rgba[..., :3].astype(np.float32) * a + under * (1 - a)
