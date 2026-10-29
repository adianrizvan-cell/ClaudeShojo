"""Place separately drawn parts on the reference artwork (scale + translation per part).

Matching is occlusion-aware: parts are placed front to back, and reference pixels already
explained by a layer in front (bangs over the eyes, hair over the horn bases) are ignored
when scoring a part behind it. A part's pixels that land on the reference's background
are penalised (a part must lie inside the character's silhouette, unless it leaves the
frame). For every scale the score of every translation comes from FFT correlations of
the masked squared difference:

  Σ m·v·(T − R)² = (m·T²) ⋆ v − 2 (m·T) ⋆ (v·R) + m ⋆ (v·R²)

with m the part's alpha, v the reference pixels it may explain, ⋆ cross-correlation.
A coarse search at half resolution is refined at full resolution.

Parts that are hidden in the reference (eyebrows under the bangs) or are expression
states (closed eyes, open mouth) are placed by rules relative to matched parts; the
report says which placement each layer got.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Sequence, Tuple

import cv2
import numpy as np
from scipy.signal import fftconvolve


@dataclass
class Fit:
    s: float  # asset px → reference px scale
    tx: float  # reference x of asset x = 0
    ty: float
    score: float  # mean squared RGB difference over the visible overlap (lower is better)
    visible: float  # share of the part's pixels that land on reference pixels it may explain
    on_background: float  # share landing on the reference background
    method: str = "matched"
    total: float = 0.0  # the full objective (score + penalties) the search minimised

    def matrix(self, extra_scale: float = 1.0, offset=(0.0, 0.0)) -> np.ndarray:
        k = extra_scale
        return np.array([[self.s * k, 0, self.tx * k + offset[0]], [0, self.s * k, self.ty * k + offset[1]]], np.float32)

    def apply(self, x, y):
        return self.s * x + self.tx, self.s * y + self.ty


def _corr(a: np.ndarray, k: np.ndarray) -> np.ndarray:
    """Valid cross-correlation of image `a` with kernel `k` (2-D)."""
    return fftconvolve(a, k[::-1, ::-1], mode="valid")


def _crop(rgba: np.ndarray):
    ys, xs = np.nonzero(rgba[..., 3] > 0)
    return rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1], int(xs.min()), int(ys.min())


def match(ref: np.ndarray, explainable: np.ndarray, background: np.ndarray, part: np.ndarray, scales: Sequence[float],
          box: Optional[Tuple[int, int, int, int]] = None, down: int = 2, bg_weight: float = 2500.0, hidden_weight: float = 1200.0,
          pad: int = 0, alpha_min: int = 160, must_cover: Optional[np.ndarray] = None, cover_weight: float = 4000.0,
          min_visible: float = 0.15, colour_weight: float = 1.0, leave_frame: str = "") -> Fit:
    """Best scale/translation of `part` (RGBA, own coordinates) on `ref` (RGB).

    explainable: bool, reference pixels this part may account for (not covered by layers in
    front). background: bool, the reference's backdrop. box: (x0, y0, x1, y1) in reference
    px that the part's centre must fall in. pad: allow the part to leave the frame by this
    many reference px (wing tips cut off by the picture edge) across the edges named in
    `leave_frame` ("l", "r", "t", "b"); beyond any other edge the padding counts as backdrop.
    colour_weight=0 fits the
    silhouette only (a part drawn lit that sits in shadow in the reference: back hair)."""
    tmpl_full, ox, oy = _crop(part)

    def search(R, V, B, C, scale_list, d, box_d, pad_d):
        best = None
        Rp = np.pad(R, ((pad_d, pad_d), (pad_d, pad_d), (0, 0)), mode="edge")
        Vp = np.pad(V, pad_d)
        Bp = np.pad(B, pad_d)
        if pad_d:
            # out of frame: unknown where the part may leave the picture, backdrop elsewhere
            if "t" not in leave_frame:
                Bp[:pad_d] = 1
            if "b" not in leave_frame:
                Bp[-pad_d:] = 1
            if "l" not in leave_frame:
                Bp[:, :pad_d] = 1
            if "r" not in leave_frame:
                Bp[:, -pad_d:] = 1
        Cp = None if C is None else np.pad(C, pad_d)
        csum = None if C is None else max(float(C.sum()), 1.0)
        for s in scale_list:
            ss = s / d
            w, h = max(3, int(round(tmpl_full.shape[1] * ss))), max(3, int(round(tmpl_full.shape[0] * ss)))
            if w >= Rp.shape[1] or h >= Rp.shape[0]:
                continue
            T = cv2.resize(tmpl_full, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
            m = (T[..., 3] >= alpha_min).astype(np.float32)
            msum = m.sum()
            if msum < 20:
                continue
            Tc = T[..., :3]
            num = _corr(Vp, (m * (Tc ** 2).sum(-1)))
            for c in range(3):
                num = num - 2 * _corr(Vp * Rp[..., c], m * Tc[..., c]) + _corr(Vp * Rp[..., c] ** 2, m)
            num = np.maximum(num, 0.0)  # FFT round-off can dip below zero
            cnt = np.maximum(_corr(Vp, m), 0.0)
            bgc = np.maximum(_corr(Bp, m), 0.0)
            score = colour_weight * num / np.maximum(cnt, 1.0) + bg_weight * bgc / msum + hidden_weight * (1 - cnt / msum)
            if Cp is not None:
                covered = np.clip(_corr(Cp, m) / csum, 0, 1)
                score = score + cover_weight * (1 - covered)
            score = np.where(cnt / msum >= min_visible, score, np.inf)
            if box_d is not None:
                x0, y0, x1, y1 = box_d
                # restrict the template centre (offset by the padding) to the box
                cy = np.arange(score.shape[0])[:, None] + h / 2 - pad_d
                cx = np.arange(score.shape[1])[None, :] + w / 2 - pad_d
                score = np.where((cx >= x0) & (cx <= x1) & (cy >= y0) & (cy <= y1), score, np.inf)
            iy, ix = np.unravel_index(int(np.argmin(score)), score.shape)
            val = float(score[iy, ix])
            if best is None or val < best[0]:
                best = (val, s, ix - pad_d, iy - pad_d, float(cnt[iy, ix] / msum), float(bgc[iy, ix] / msum), float(num[iy, ix] / max(cnt[iy, ix], 1)))
        return best

    blur = cv2.GaussianBlur(ref.astype(np.float32), (0, 0), 1.0)
    R2 = cv2.resize(blur, (ref.shape[1] // down, ref.shape[0] // down), interpolation=cv2.INTER_AREA)
    V2 = cv2.resize(explainable.astype(np.float32), (R2.shape[1], R2.shape[0]), interpolation=cv2.INTER_AREA)
    B2 = cv2.resize(background.astype(np.float32), (R2.shape[1], R2.shape[0]), interpolation=cv2.INTER_AREA)
    C2 = None if must_cover is None else cv2.resize(must_cover.astype(np.float32), (R2.shape[1], R2.shape[0]), interpolation=cv2.INTER_AREA)
    box2 = None if box is None else tuple(v / down for v in box)
    coarse = search(R2, V2, B2, C2, scales, down, box2, pad // down)
    if coarse is None or not np.isfinite(coarse[0]):
        raise ValueError("part does not fit the reference at any scale tried")
    _, s0, x0, y0, *_ = coarse
    # refine at full resolution around the coarse answer
    fine_scales = [s0 * f for f in np.linspace(0.97, 1.03, 7)]
    cx, cy = x0 * down + tmpl_full.shape[1] * s0 / 2, y0 * down + tmpl_full.shape[0] * s0 / 2
    box1 = (cx - 2 * down - 4, cy - 2 * down - 4, cx + 2 * down + 4, cy + 2 * down + 4)
    C1 = None if must_cover is None else must_cover.astype(np.float32)
    fine = search(blur, explainable.astype(np.float32), background.astype(np.float32), C1, fine_scales, 1, box1, pad)
    if fine is None or not np.isfinite(fine[0]):
        val, s, x, y, vis, bg, mse = coarse
        x, y = x * down, y * down
    else:
        val, s, x, y, vis, bg, mse = fine
    return Fit(float(s), float(x - s * ox), float(y - s * oy), float(mse), vis, bg, total=float(val))


def warp(part: np.ndarray, M: np.ndarray, size: Tuple[int, int]) -> np.ndarray:
    """Warp a straight-alpha RGBA with premultiplied interpolation (no dark/bright fringes)."""
    a = part[..., 3:4].astype(np.float32) / 255
    pre = np.dstack([part[..., :3].astype(np.float32) * a, a * 255])
    scale = float(np.sqrt(abs(np.linalg.det(M[:, :2]))))
    interp = cv2.INTER_AREA if scale < 0.8 else cv2.INTER_CUBIC
    if scale < 0.8:
        # INTER_AREA isn't supported by warpAffine: downsample first, then place
        small = cv2.resize(pre, (max(1, int(round(part.shape[1] * scale))), max(1, int(round(part.shape[0] * scale)))), interpolation=cv2.INTER_AREA)
        M2 = M.copy()
        M2[:, :2] = M[:, :2] / scale
        out = cv2.warpAffine(small, M2, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    else:
        out = cv2.warpAffine(pre, M, size, flags=interp, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    out = np.clip(out, 0, 255)
    alpha = out[..., 3:4] / 255
    rgb = np.where(alpha > 1e-3, out[..., :3] / np.maximum(alpha, 1e-3), 0)
    res = np.dstack([np.clip(rgb, 0, 255), out[..., 3]]).round().astype(np.uint8)
    res[res[..., 3] == 0, :3] = 0
    return res


@dataclass
class RowFit:
    """Non-rigid placement for a mostly hidden part (back hair): each reference row y gets a
    horizontal span [left, right] that the part's row `src_row` is stretched onto."""
    rows: np.ndarray  # reference rows (float, ascending)
    src_rows: np.ndarray  # asset row for each reference row
    left: np.ndarray  # target span per reference row
    right: np.ndarray
    src_left: np.ndarray  # the asset's own span on its row
    src_right: np.ndarray
    max_stretch: float  # largest horizontal stretch relative to the vertical scale
    method: str = "row-wise silhouette fit"

    def remap(self, part: np.ndarray, size: Tuple[int, int], k: float = 1.0, offset=(0.0, 0.0)) -> np.ndarray:
        """Render on a canvas whose coordinates are reference × k + offset."""
        Wc, Hc = size
        yc = (np.arange(Hc, dtype=np.float32) - offset[1]) / k  # reference row of each canvas row
        sr = np.interp(yc, self.rows, self.src_rows, left=np.nan, right=np.nan)
        L = np.interp(yc, self.rows, self.left)
        R = np.interp(yc, self.rows, self.right)
        sl = np.interp(yc, self.rows, self.src_left)
        srr = np.interp(yc, self.rows, self.src_right)
        xc = (np.arange(Wc, dtype=np.float32) - offset[0]) / k
        u = (xc[None, :] - L[:, None]) / np.maximum(R - L, 1e-3)[:, None]
        mapx = (sl[:, None] + u * (srr - sl)[:, None]).astype(np.float32)
        mapy = np.repeat(sr[:, None], Wc, 1).astype(np.float32)
        bad = ~np.isfinite(mapy) | (u < -0.02) | (u > 1.02)
        mapx[bad], mapy[bad] = -10, -10
        a = part[..., 3:4].astype(np.float32) / 255
        pre = np.dstack([part[..., :3].astype(np.float32) * a, a * 255])
        out = cv2.remap(pre, mapx, mapy, interpolation=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        out = np.clip(out, 0, 255)
        al = out[..., 3:4] / 255
        rgb = np.where(al > 1e-3, out[..., :3] / np.maximum(al, 1e-3), 0)
        res = np.dstack([np.clip(rgb, 0, 255), out[..., 3]]).round().astype(np.uint8)
        res[res[..., 3] == 0, :3] = 0
        return res


def fit_rows(part: np.ndarray, target: np.ndarray, top: float, bottom: float, smooth: int = 31, margin: float = 6.0) -> RowFit:
    """Map the part's rows linearly onto [top, bottom] and stretch every row onto the span
    of `target` (bool, reference px) on that row, shrunk by `margin` so it stays hidden
    behind whatever defines the target's edge."""
    a = part[..., 3] > 128
    prow = np.nonzero(a.any(1))[0]
    p0, p1 = prow.min(), prow.max()
    H = target.shape[0]
    rows = np.arange(int(np.floor(top)), int(np.ceil(bottom)) + 1, dtype=np.float32)
    src_rows = p0 + (rows - top) / max(bottom - top, 1) * (p1 - p0)
    sl = np.array([np.nonzero(a[int(round(r))])[0].min() if a[int(round(r))].any() else np.nan for r in src_rows])
    sr = np.array([np.nonzero(a[int(round(r))])[0].max() if a[int(round(r))].any() else np.nan for r in src_rows])
    tl = np.full(len(rows), np.nan)
    tr = np.full(len(rows), np.nan)
    for i, y in enumerate(rows.astype(int)):
        if 0 <= y < H and target[y].any():
            xs = np.nonzero(target[y])[0]
            tl[i], tr[i] = xs.min() + margin, xs.max() - margin
    # rows beyond the target (below the frame): keep the last known span
    for arr in (tl, tr, sl, sr):
        ok = np.isfinite(arr)
        if ok.any():
            arr[~ok] = np.interp(np.nonzero(~ok)[0], np.nonzero(ok)[0], arr[ok])
    # smooth the spans so the stretch varies gently (running median, then mean)
    from scipy.ndimage import median_filter, uniform_filter1d

    tl = uniform_filter1d(median_filter(tl, smooth, mode="nearest"), smooth, mode="nearest")
    tr = uniform_filter1d(median_filter(tr, smooth, mode="nearest"), smooth, mode="nearest")
    vscale = (bottom - top) / max(p1 - p0, 1)
    stretch = (tr - tl) / np.maximum((sr - sl) * vscale, 1e-3)
    return RowFit(rows, src_rows, tl, tr, sl, sr, float(np.nanmax(stretch)))
