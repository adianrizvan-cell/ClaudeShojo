"""Split a drawn open eye into Live2D layers: eye white, iris, lashes.

Input is one eye on a white background (several eyes per image are fine: pass a mask
of the eye to work on). The eye white is the only near-white, unsaturated area that is
fenced in by the lashes, the lower lid line and the lid shading; the iris is the large
saturated disc inside the eye; everything else (upper lash, lower lid line, lid shading,
crease) is the lash layer and keeps its soft alpha.

Hidden parts are completed so the eye can move:
- the iris continues as an ellipse under the upper lash; the hidden band is filled by
  carrying each ring (radius) of the visible iris around the circle (polar completion),
  which keeps the iris's radial structure instead of smearing it;
- the eye white continues behind the iris; each row takes the colour profile of the
  visible eye white on that row (the shadow under the lash stays a shadow).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
from scipy import ndimage as ndi

from .cutout import _flood_background


@dataclass
class EyeLayers:
    eyewhite: np.ndarray  # RGBA, full image size
    iris: np.ndarray
    lash: np.ndarray
    ellipse: Tuple[Tuple[float, float], Tuple[float, float], float]  # iris (centre, axes, angle)
    opening: np.ndarray  # bool: visible eye white + iris
    notes: List[str] = field(default_factory=list)


def _hsv(rgb: np.ndarray):
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    return hsv[..., 0] * 360 / 256, hsv[..., 1] / 255, hsv[..., 2] / 255


def _largest(mask: np.ndarray) -> np.ndarray:
    lab, n = ndi.label(mask)
    if not n:
        return mask
    sizes = ndi.sum(mask, lab, np.arange(1, n + 1))
    return lab == (1 + int(np.argmax(sizes)))


def _polar_fill(rgb: np.ndarray, known: np.ndarray, todo: np.ndarray, centre, axes) -> np.ndarray:
    """Fill `todo` pixels of an (elliptical) iris from known pixels at the same normalised
    radius, interpolating around the circle between the nearest known angles."""
    out = rgb.astype(np.float32).copy()
    cx, cy = centre
    ax, ay = axes[0] / 2, axes[1] / 2
    yy, xx = np.nonzero(known | todo)
    rr = np.sqrt(((xx - cx) / ax) ** 2 + ((yy - cy) / ay) ** 2)
    th = np.arctan2((yy - cy) / ay, (xx - cx) / ax)
    nr, nt = 48, 360
    ri = np.clip((rr * nr).astype(int), 0, nr - 1)
    ti = ((th + np.pi) / (2 * np.pi) * nt).astype(int) % nt
    kn = known[yy, xx]
    acc = np.zeros((nr, nt, 3), np.float64)
    cnt = np.zeros((nr, nt), np.float64)
    np.add.at(acc, (ri[kn], ti[kn]), out[yy[kn], xx[kn]])
    np.add.at(cnt, (ri[kn], ti[kn]), 1)
    grid = np.zeros((nr, nt, 3), np.float32)
    have = cnt > 0
    grid[have] = (acc[have] / cnt[have][:, None]).astype(np.float32)
    for r in range(nr):
        ks = np.nonzero(have[r])[0]
        if not len(ks):
            continue
        # circular linear interpolation over the missing angles of this ring
        ext = np.concatenate([ks - nt, ks, ks + nt])
        for c in range(3):
            vals = np.tile(grid[r, ks, c], 3)
            grid[r, :, c] = np.interp(np.arange(nt), ext, vals)
        have[r] = True
    # rings with no known pixel at all take the nearest ring that has some
    rows_known = np.nonzero(have.any(1))[0]
    for r in range(nr):
        if not have[r].any() and len(rows_known):
            grid[r] = grid[rows_known[np.argmin(np.abs(rows_known - r))]]
    td = todo[yy, xx]
    out[yy[td], xx[td]] = grid[ri[td], ti[td]]
    return out


def _robust_poly(x: np.ndarray, y: np.ndarray, deg: int = 2, iters: int = 5, tol: float = 3.0):
    keep = np.ones(len(x), bool)
    p = np.polyfit(x, y, min(deg, max(0, len(x) - 1)))
    for _ in range(iters):
        p = np.polyfit(x[keep], y[keep], min(deg, max(0, keep.sum() - 1)))
        r = np.abs(np.polyval(p, x) - y)
        new = r < max(tol, 2.5 * float(np.median(r[keep])))
        if new.sum() < deg + 2 or (new == keep).all():
            break
        keep = new
    return p, keep


def split_eye(rgb: np.ndarray, overlay_rgba: np.ndarray, region: np.ndarray) -> EyeLayers:
    """`rgb`: the raw drawing (white background); `overlay_rgba`: its colour-to-alpha cutout;
    `region`: bool mask selecting this eye."""
    H, W = region.shape
    notes: List[str] = []
    hue, sat, val = _hsv(rgb)
    raw = rgb.astype(np.float32)
    drawn = region & (overlay_rgba[..., 3] > 0)
    ys, xs = np.nonzero(drawn)
    by0, by1, bx0, bx1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1

    # 1. Iris core: the largest saturated, not-too-dark blob inside the iris circle (Hough),
    #    which keeps the brown lid line and the lid shading out of it.
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    crop = cv2.GaussianBlur(gray[by0:by1, bx0:bx1], (0, 0), 2)
    w = bx1 - bx0
    circles = cv2.HoughCircles(crop, cv2.HOUGH_GRADIENT, dp=1, minDist=w, param1=80, param2=20, minRadius=int(0.15 * w), maxRadius=int(0.32 * w))
    if circles is None:
        raise ValueError("no iris circle found in this eye")
    hx, hy, hr = circles[0][0]
    hx, hy = hx + bx0, hy + by0
    yy0, xx0 = np.mgrid[0:H, 0:W]
    disc = (xx0 - hx) ** 2 + (yy0 - hy) ** 2 < (0.95 * hr) ** 2
    cand = (sat >= 0.2) & (val >= 0.25) & drawn & disc
    cand &= ~((val > 0.9) & (sat < 0.3) & (np.abs(((hue + 180) % 360) - 180) < 40))
    cand = cv2.morphologyEx(cand.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)).astype(bool)
    core = ndi.binary_fill_holes(_largest(cand))
    if core.sum() < 200:
        raise ValueError("no iris found in this eye")
    cys, cxs = np.nonzero(core)
    widths = np.array([np.ptp(cxs[cys == y]) if (cys == y).any() else 0 for y in range(H)])
    icy = int(np.argmax(widths))  # anime irises are widest at their centre
    row = cxs[cys == icy]
    ixl, ixr = row.min(), row.max()
    icx, irx = (ixl + ixr) / 2, (ixr - ixl) / 2 + 2  # + the dark rim

    # 2. Eye-white columns either side of the iris: lash bottom edge and lower lid line.
    tops, bots = [], []
    for x in range(bx0, bx1):
        colv, cols = val[:, x], sat[:, x]
        in_iris = abs(x - icx) <= irx
        band = slice(int(icy - 1.6 * irx), int(icy + 1.4 * irx))
        if not in_iris:
            ok = (cols[band] < 0.22) & (colv[band] > 0.55) & (colv[band] < 0.985) & region[band, x]
            ok = ndi.binary_closing(ok, iterations=1)  # bridge 1-2 px specks
            runs, n = ndi.label(ok)
            if not n:
                continue
            # the eye white is the run nearest the iris's centre row (not lid shading above)
            centres = ndi.mean(np.arange(len(ok)), runs, np.arange(1, n + 1)) + band.start
            k = int(np.argmin(np.abs(centres - icy))) + 1
            idx = np.nonzero(runs == k)[0]
            if len(idx) < 2 or abs(centres[k - 1] - icy) > 0.9 * irx:
                continue
            w0, w1 = band.start + idx.min(), band.start + idx.max()
            up = np.nonzero(colv[:w0] < 0.45)[0]
            if len(up):
                tops.append((x, up.max() + 1))
            dn = np.nonzero((colv[w1:] < 0.72) & (cols[w1:] > 0.15))[0]
            if len(dn) and dn.min() < 0.8 * irx:
                bots.append((x, w1 + dn.min()))
        else:
            ic = np.nonzero(core[:, x])[0]
            if len(ic):
                # the iris's visible top edge is where the lash covers it
                tops.append((x, ic.min()))
                dn = np.nonzero((colv[ic.max():] < 0.68) & (cols[ic.max():] > 0.2))[0]
                if len(dn) and dn.min() < 12:
                    bots.append((x, ic.max() + dn.min()))
    if len(tops) < 6 or len(bots) < 6:
        raise ValueError(f"eye outline not found (lash samples {len(tops)}, lid samples {len(bots)})")
    tops, bots = np.array(tops, float), np.array(bots, float)
    pt, kt = _robust_poly(tops[:, 0], tops[:, 1], deg=2)
    pb, kb = _robust_poly(bots[:, 0], bots[:, 1], deg=2)
    # The eye corners: the outermost eye-white samples. Refit both lids through them (heavily
    # weighted) so the lids meet in a point instead of ending in a vertical cut.
    lo = min(tops[kt, 0].min(), bots[kb, 0].min())
    hi = max(tops[kt, 0].max(), bots[kb, 0].max())
    corners = []
    for xc in (lo - 2, hi + 2):
        corners.append((xc, (np.polyval(pt, xc) + np.polyval(pb, xc)) / 2))
    def refit(samples, keep):
        xs_ = np.concatenate([samples[keep, 0], [c[0] for c in corners]])
        ys_ = np.concatenate([samples[keep, 1], [c[1] for c in corners]])
        w_ = np.concatenate([np.ones(keep.sum()), np.full(2, 0.6 * keep.sum())])
        return np.polyfit(xs_, ys_, 2, w=np.sqrt(w_))
    pt, pb = refit(tops, kt), refit(bots, kb)
    xx = np.arange(W)
    yt, yb = np.polyval(pt, xx), np.polyval(pb, xx)
    yy = np.arange(H)[:, None]
    opening = (yy >= yt[None, :]) & (yy <= yb[None, :]) & region
    opening &= (xx[None, :] >= lo - 3) & (xx[None, :] <= hi + 3)
    between = opening.copy()  # lid-to-lid area before stroke exclusion
    opening &= ~((overlay_rgba[..., 3] > 0) & (val < 0.42) & ~core)  # never swallow lash strokes
    # every visible iris pixel belongs inside the opening, even where a fitted lid passes over it
    opening |= ndi.binary_dilation(core, iterations=1) & drawn & ~(val < 0.42)
    opening = ndi.binary_fill_holes(_largest(opening))

    # 3. Iris ellipse (upright; vertical radius from the visible bottom, within anime
    #    proportions). Inside the opening, everything within the ellipse is iris (rim,
    #    pupil and highlights included); outside it only genuinely white pixels are eye white.
    bottom_visible = (yb[int(icx)] - icy) if 0 <= int(icx) < W else irx
    iry = max(1.12 * irx, min(1.35 * irx, bottom_visible + 2))
    ell = np.zeros((H, W), np.uint8)
    cv2.ellipse(ell, ((float(icx), float(icy)), (float(2 * irx + 2), float(2 * iry + 2)), 0.0), 1, -1)
    ell = ell.astype(bool)
    # the drawn dark rim sits on the ellipse: anything between the lids within 4 px of it is
    # iris, however dark (it must move with the iris, not stay behind in the lash layer)
    rim_zone = ndi.binary_dilation(ell, iterations=4) & (np.arange(H)[:, None] < icy + 0.6 * iry)  # not the lower lid
    iris_vis = (opening & ell) | (between & rim_zone & drawn)
    white = opening & ~ell & (sat < 0.25) & (val > 0.5) & ~iris_vis
    iris_full = (ell | iris_vis) & region
    # Stray strokes inside the lids stay in the lash layer; the opening is iris + eye white.
    # The iris's soft edge bleeds into the adjacent eye white: there the eye white is rebuilt
    # (`white` = trusted eye-white pixels) instead of keeping a faint iris outline behind.
    edge_band = ndi.binary_dilation(iris_vis, iterations=3) & white
    opening = iris_vis | white
    white = white & ~edge_band

    # 4. Layers.
    # anti-aliased edge pixels would carry eye-white colour round the hidden top: don't use them
    known = ndi.binary_erosion(iris_vis, iterations=2) if ndi.binary_erosion(iris_vis, iterations=2).sum() > 100 else iris_vis
    # highlights are reflections, not iris texture: don't spread them round the hidden top
    known = known & ~ndi.binary_dilation((val > 0.88) & (sat < 0.25), iterations=2)
    # only hidden pixels are filled; visible ones (including the drawn rim) keep their colour
    iris_rgb = _polar_fill(raw, known, iris_full & ~iris_vis, (icx, icy), (2 * irx, 2 * iry))
    iris = np.zeros((H, W, 4), np.uint8)
    iris[..., :3] = np.clip(iris_rgb, 0, 255).astype(np.uint8)
    alpha = np.where(iris_full, 1.0, 0.0).astype(np.float32)
    # The drawn iris edge is anti-aliased into the eye white: unmix it so a moving iris
    # doesn't drag a pale outline along.
    if white.any():
        from .matting import _nearest, unmix_alpha

        edge = iris_vis & ndi.binary_dilation(white, iterations=2)
        if edge.any():
            F = _nearest(raw, known)
            Bc = _nearest(raw, white)
            a = unmix_alpha(raw[edge], F[edge], Bc[edge], min_contrast=20.0)
            a = np.where(np.isnan(a), 1.0, a)
            alpha[edge] = np.maximum(a, 0.0)
            iris_rgb2 = iris[..., :3].astype(np.float32)
            iris_rgb2[edge] = F[edge]
            iris[..., :3] = np.clip(iris_rgb2, 0, 255).astype(np.uint8)
    iris[..., 3] = np.round(alpha * 255).astype(np.uint8)

    ew_mask = ndi.binary_dilation(opening, iterations=2) & region  # slides under the lash
    ewrgb = raw.copy()
    hidden = ew_mask & ~white
    # Behind the iris: interpolate each row between the visible eye white on its left and
    # right (keeps the shadow under the lash and any left/right difference), rows without
    # visible white take the nearest row that has some; then a light vertical smoothing of
    # the reconstructed pixels only.
    src = ndi.binary_erosion(white, iterations=1) if ndi.binary_erosion(white, iterations=1).sum() > 50 else white
    ref_rows = np.nonzero(src.sum(1) >= 2)[0]
    fill = np.zeros_like(raw)
    for y in np.nonzero(hidden.any(1))[0]:
        yr = y if src[y].sum() >= 2 else (ref_rows[np.argmin(np.abs(ref_rows - y))] if len(ref_rows) else None)
        if yr is None:
            fill[y][hidden[y]] = np.median(raw[white], 0) if white.any() else (246, 244, 246)
            continue
        kx = np.nonzero(src[yr])[0]
        hx = np.nonzero(hidden[y])[0]
        for c in range(3):
            fill[y, hx, c] = np.interp(hx, kx, raw[yr, kx, c])
    sm = ndi.uniform_filter(fill, size=(5, 1, 1))
    wt = ndi.uniform_filter(hidden.astype(np.float32), size=(5, 1))
    sm = np.where(wt[..., None] > 0, sm / np.maximum(wt[..., None], 1e-3) * (wt[..., None] > 0), fill)
    ewrgb[hidden] = np.where(np.isfinite(sm[hidden]), sm[hidden], fill[hidden])
    eyewhite = np.zeros((H, W, 4), np.uint8)
    eyewhite[..., :3] = np.clip(ewrgb, 0, 255).astype(np.uint8)
    eyewhite[..., 3] = np.where(ew_mask, 255, 0).astype(np.uint8)

    lash = overlay_rgba.copy()
    lash[~region] = 0
    lash[opening, 3] = 0
    lash[lash[..., 3] == 0, :3] = 0
    if white.sum() < 50:
        notes.append("very little visible eye white found")
    notes.append(f"lash samples {int(kt.sum())}/{len(tops)}, lid samples {int(kb.sum())}/{len(bots)}")
    return EyeLayers(eyewhite, iris, lash, ((float(icx), float(icy)), (float(2 * irx), float(2 * iry)), 0.0), opening, notes)
