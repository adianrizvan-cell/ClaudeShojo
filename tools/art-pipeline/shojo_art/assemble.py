"""Assemble separately drawn parts into a layered model on the reference composition.

Inputs: one drawing per part (see parts.SPECS) and the reference artwork the parts were
drawn from. Every layer is placed with the method its situation allows, and the report
says which one each got:

- matched: scale + position found by occlusion-aware matching against the reference
  (align.match), front to back, so hair over the eyes or horns doesn't spoil the fit;
- same drawing layout: a state drawn on the same canvas layout as a matched part (closed
  eyes ↔ open eyes) reuses that part's placement;
- silhouette fit: the back hair (mostly hidden, drawn lit while the reference shows it in
  shadow) is scaled uniformly to cover the hair no other layer explains, with its crown
  kept under the front hair and as little as possible spilling onto the backdrop;
- rule: parts the reference doesn't show (eyebrows under the bangs, the open mouth) are
  placed by proportion to matched parts. These need a human look.

Layers are rendered on a canvas `k` times the reference size (default 2), widened so cut-off
wing tips fit, with premultiplied resampling.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from scipy import ndimage as ndi

from .align import Fit, match, warp
from .parts import Piece, build_pieces

# front → back
ORDER = [
    "front hair",
    "eyebrow-l", "eyebrow-r",
    "eye close-l", "eye close-r",
    "eyelash-l", "irides-l", "eyewhite-l",
    "eyelash-r", "irides-r", "eyewhite-r",
    "mouth open", "mouth close",
    "headwear-l", "headwear-r",
    "face",
    "neck", "topwear",
    "back hair",
    "wings-l", "wings-r",
]
CLIPPED = {"irides-l": "eyewhite-l", "irides-r": "eyewhite-r"}  # layer → its clipping base (directly below)
STATES = ("eye close-l", "eye close-r", "mouth open")


@dataclass
class Placement:
    name: str
    fit: Fit
    method: str
    notes: List[str] = field(default_factory=list)


@dataclass
class Assembly:
    canvas: Tuple[int, int]  # width, height
    k: float  # canvas px per reference px
    offset: Tuple[float, float]  # canvas = reference·k + offset
    layers: Dict[str, np.ndarray]  # canvas-sized RGBA (irides unclipped: full disc)
    order: List[str]
    placements: Dict[str, Placement]
    notes: List[str]

    def neutral_composite(self, background=(238, 238, 238)) -> np.ndarray:
        H, W = self.canvas[1], self.canvas[0]
        out = np.empty((H, W, 3), np.float32)
        out[:] = background
        for n in reversed(self.order):
            if n in STATES:
                continue
            L = self.layers[n]
            a = L[..., 3:4].astype(np.float32) / 255
            if n in CLIPPED:
                a = a * (self.layers[CLIPPED[n]][..., 3:4].astype(np.float32) / 255)
            out = L[..., :3].astype(np.float32) * a + out * (1 - a)
        return out.clip(0, 255).astype(np.uint8)


def _bbox(a: np.ndarray, thr: int = 128):
    ys, xs = np.nonzero(a > thr)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def _eye_composite(pieces: Dict[str, Piece], side: str) -> np.ndarray:
    ew, ir, la = (pieces[f"{p}-{side}"].rgba for p in ("eyewhite", "irides", "eyelash"))
    out = np.zeros(ew.shape[:2] + (3,), np.float32)
    a = np.zeros(ew.shape[:2], np.float32)
    clip = ir.copy()
    clip[..., 3] = np.minimum(ir[..., 3], ew[..., 3])
    for L in (ew, clip, la):
        al = L[..., 3:4].astype(np.float32) / 255
        out = L[..., :3] * al + out * (1 - al)
        a = al[..., 0] + a * (1 - al[..., 0])
    rgb = np.where(a[..., None] > 0, out / np.maximum(a[..., None], 1e-3), 0)
    return np.dstack([rgb, a * 255]).clip(0, 255).astype(np.uint8)


def _box_around(b, grow: float, min_half: float = 20):
    x0, y0, x1, y1 = b
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    hw, hh = max(min_half, (x1 - x0) * grow), max(min_half, (y1 - y0) * grow)
    return (cx - hw, cy - hh, cx + hw, cy + hh)


def place(pieces: Dict[str, Piece], ref: np.ndarray, log=print) -> Tuple[Dict[str, Placement], List[str]]:
    from .decompose import classify, find_landmarks

    H, W = ref.shape[:2]
    notes: List[str] = []
    c = classify(ref)
    lm = find_landmarks(c, ref.copy())
    bg = ~c.fg
    placements: Dict[str, Placement] = {}
    rendered: Dict[str, np.ndarray] = {}

    def put(name, fit, method, extra=None):
        placements[name] = Placement(name, fit, method, list(extra or []))
        rendered[name] = warp(pieces[name].rgba, fit.matrix(), (W, H))

    def covered(names):
        m = np.zeros((H, W), bool)
        for n in names:
            if n in rendered:
                m |= rendered[n][..., 3] > 128
        return m

    def width(rgba, thr=200):
        x0, _, x1, _ = _bbox(rgba[..., 3], thr)
        return x1 - x0

    # 1. Parts drawn on the reference canvas itself (or close to it): front hair, body.
    for n in ("front hair", "topwear"):
        if n not in pieces:
            continue
        f = match(ref, ~covered([x for x in ("front hair",) if x != n]), bg, pieces[n].rgba, np.arange(0.85, 1.16, 0.03), box=(W * 0.3, H * 0.2, W * 0.7, H * 0.95))
        put(n, f, "matched")
        log(f"  {n}: scale {f.s:.3f}, offset ({f.tx:.1f}, {f.ty:.1f})")
    if "neck" in pieces and "topwear" in placements:
        put("neck", placements["topwear"].fit, "same drawing as the clothing")

    # 2. Eyes (one placement per eye for white, iris and lashes), then the closed mouth.
    for side in ("l", "r"):
        if f"irides-{side}" not in pieces:
            continue
        comp = _eye_composite(pieces, side)
        b = lm.eye_box[side]
        s0 = (b[2] - b[0]) / max(width(comp, 100), 1)
        f = match(ref, ~covered(["front hair"]), bg, comp, np.arange(0.6, 1.41, 0.04) * s0, box=_box_around(b, 0.3))
        for n in (f"eyelash-{side}", f"irides-{side}", f"eyewhite-{side}"):
            put(n, f, "matched (whole eye)")
        log(f"  eye {side}: scale {f.s:.3f}, {f.visible * 100:.0f}% visible")
    if "mouth close" in pieces:
        mb = _bbox(lm.mouth.astype(np.uint8) * 255)
        s0 = (mb[2] - mb[0]) / max(width(pieces["mouth close"].rgba), 1)
        f = match(ref, ~covered(["front hair"]), bg, pieces["mouth close"].rgba, np.arange(0.6, 1.5, 0.04) * s0, box=_box_around(mb, 0.4))
        put("mouth close", f, "matched")
        log(f"  mouth: scale {f.s:.3f}")

    # 3. Face behind eyes and mouth, horns behind the front hair.
    front = [n for n in placements]
    if "face" in pieces:
        fb = _bbox(lm.face_hull.astype(np.uint8) * 255)
        # the drawing's width includes the ears and its box the whole skull: search widely
        s0 = (fb[2] - fb[0]) / max(width(pieces["face"].rgba), 1)
        # Most of the face is hidden (bangs, side hair), so visibility isn't rewarded; instead
        # the face must account for all the skin the reference shows between the features.
        skin = lm.face & ~covered(front)
        f = match(ref, ~covered(front), bg, pieces["face"].rgba, np.arange(0.8, 2.3, 0.03) * s0, box=_box_around(fb, 0.6),
                  hidden_weight=0.0, must_cover=skin, cover_weight=4000.0, min_visible=0.05)
        put("face", f, "matched")
        log(f"  face: scale {f.s:.3f}, {f.visible * 100:.0f}% visible")
    for side in ("l", "r"):
        n = f"headwear-{side}"
        if n not in pieces or not lm.horns[side].any():
            continue
        hb = _bbox(lm.horns[side].astype(np.uint8) * 255)
        _, py0, _, py1 = _bbox(pieces[n].rgba[..., 3])
        s0 = (hb[3] - hb[1]) / max(py1 - py0, 1)
        f = match(ref, ~covered(["front hair"]), bg, pieces[n].rgba, np.arange(0.7, 1.75, 0.03) * s0, box=_box_around(hb, 0.5))
        put(n, f, "matched")
        log(f"  {n}: scale {f.s:.3f}")

    # 4. Wings (may leave the frame at the sides); hair-coloured pixels can't be wing.
    import cv2

    hsv = cv2.cvtColor(ref, cv2.COLOR_RGB2HSV_FULL).astype(np.float32)
    hue, sat, val = hsv[..., 0] * 360 / 256, hsv[..., 1] / 255, hsv[..., 2] / 255
    hairlike = ((hue >= 8) & (hue <= 32) & (sat > 0.45) & (val > 0.45)) | ((hue >= 255) & (hue <= 345) & (sat > 0.18) & (val > 0.3))
    expl = ~covered(list(placements)) & ~hairlike
    for side in ("l", "r"):
        n = f"wings-{side}"
        if n not in pieces or not lm.wings[side].any():
            continue
        wb = _bbox(lm.wings[side].astype(np.uint8) * 255)
        s0 = (wb[2] - wb[0]) / max(width(pieces[n].rgba), 1)
        f = match(ref, expl, bg, pieces[n].rgba, np.arange(0.8, 2.3, 0.05) * s0, box=_box_around(wb, 0.7, 80), pad=int(0.35 * W), leave_frame="lr")
        put(n, f, "matched (may extend past the picture edge)")
        log(f"  {n}: scale {f.s:.3f}, {f.visible * 100:.0f}% visible")

    # 5. Back hair: silhouette fit (see module docstring).
    if "back hair" in pieces and "front hair" in rendered:
        f, info = fit_back_hair(pieces["back hair"].rgba, rendered["front hair"][..., 3] > 128, covered(list(placements)), bg, hairlike)
        put("back hair", f, "silhouette fit", [info])
        log(f"  back hair: scale {f.s:.3f}; {info}")

    # 6. States and hidden parts by rule.
    for side in ("l", "r"):
        if f"eye close-{side}" in pieces and f"eyelash-{side}" in placements:
            put(f"eye close-{side}", placements[f"eyelash-{side}"].fit, "same drawing layout as the open eye")
        n = f"eyebrow-{side}"
        if n in pieces and f"eyelash-{side}" in placements:
            ef = placements[f"eyelash-{side}"].fit
            ex0, ey0, ex1, ey1 = _bbox(pieces[f"eyelash-{side}"].rgba[..., 3], 100)
            (rx0, ry0), (rx1, ry1) = ef.apply(ex0, ey0), ef.apply(ex1, ey1)
            bx0, by0, bx1, by1 = _bbox(pieces[n].rgba[..., 3], 100)
            s = 0.9 * (rx1 - rx0) / max(bx1 - bx0, 1)
            gap = 0.45 * (ry1 - ry0)
            tx = (rx0 + rx1) / 2 - s * (bx0 + bx1) / 2
            ty = ry0 - gap - s * by1
            put(n, Fit(s, tx, ty, 0, 0, 0, "rule"), "rule: 0.9 × eye width, centred above the eye, 0.45 × eye height above the lashes (hidden under the bangs in the reference)")
    if "mouth open" in pieces and "mouth close" in placements:
        mf = placements["mouth close"].fit
        cx0, cy0, cx1, cy1 = _bbox(pieces["mouth close"].rgba[..., 3], 200)
        (rx0, ry0), (rx1, ry1) = mf.apply(cx0, cy0), mf.apply(cx1, cy1)
        ox0, oy0, ox1, oy1 = _bbox(pieces["mouth open"].rgba[..., 3], 200)
        s = (rx1 - rx0) / max(ox1 - ox0, 1)
        h_open = s * (oy1 - oy0)
        mid = (ry0 + ry1) / 2
        tx = (rx0 + rx1) / 2 - s * (ox0 + ox1) / 2
        ty = (mid - 0.3 * h_open) - s * oy0
        put("mouth open", Fit(s, tx, ty, 0, 0, 0, "rule"), "rule: as wide as the closed mouth, opening downward from it (drawn at twice that width on its own canvas)")
    missing = [n for n in ORDER if n in pieces and n not in placements]
    if missing:
        notes.append("not placed: " + ", ".join(missing))
    return placements, notes


def fit_back_hair(part: np.ndarray, front_hair: np.ndarray, covered: np.ndarray, bg: np.ndarray, hairlike: np.ndarray) -> Tuple[Fit, str]:
    import cv2

    H, W = front_hair.shape
    yy, xx = np.mgrid[-15:16, -15:16]
    fh_open = ndi.binary_opening(front_hair, structure=(xx ** 2 + yy ** 2) <= 225)  # drop the ahoge
    rows = np.nonzero(fh_open.any(1))[0]
    crown_top = int(rows.min())
    cx_ref = float(np.mean(np.nonzero(fh_open)[1]))
    resid = hairlike & ~covered & ~bg
    lab, n = ndi.label(resid)
    if n:
        sizes = ndi.sum(resid, lab, np.arange(1, n + 1))
        resid = np.isin(lab, np.arange(1, n + 1)[sizes >= 300])
    a = part[..., 3] > 128
    ys, xs = np.nonzero(a)
    top0, cx0 = ys.min(), (xs.min() + xs.max()) / 2
    top_zone = np.zeros((H, W), bool)
    top_zone[: crown_top + 160] = True
    best = None
    for s in np.arange(1.0, 2.31, 0.05):
        for dy in range(0, 161, 4):
            M = np.array([[s, 0, cx_ref - s * cx0], [0, s, crown_top + 10 + dy - s * top0]], np.float32)
            m = cv2.warpAffine(a.astype(np.uint8), M, (W, H), flags=cv2.INTER_NEAREST).astype(bool)
            vis = m & ~covered
            if (vis & bg & top_zone).sum() <= 20:
                break
        on_bg = int((vis & bg).sum())
        cov = float((m & resid).sum() / max(resid.sum(), 1))
        score = cov - 3.0 * on_bg / max(resid.sum(), 1)
        if best is None or score > best[0]:
            best = (score, s, dy, cov, on_bg)
    _, s, dy, cov, on_bg = best
    f = Fit(float(s), float(cx_ref - s * cx0), float(crown_top + 10 + dy - s * top0), 0.0, 0.0, on_bg / max(a.sum() * s * s, 1), "silhouette fit")
    return f, f"covers {cov * 100:.0f}% of the hair no other layer explains; {on_bg} px on the backdrop; crown hidden under the front hair"


def render(pieces: Dict[str, Piece], placements: Dict[str, Placement], ref_size: Tuple[int, int], k: float = 2.0, margin: int = 8) -> Tuple[Dict[str, np.ndarray], Tuple[int, int], Tuple[float, float]]:
    W, H = ref_size
    # widen the canvas so every placed part fits (wing tips past the picture edge); the
    # bottom stays the picture's bottom (the body is cut there in the drawings too)
    x0, x1 = 0.0, float(W)
    for n, p in placements.items():
        bx0, by0, bx1, by1 = _bbox(pieces[n].rgba[..., 3], 8)
        (ax, _), (bx, _) = p.fit.apply(bx0, by0), p.fit.apply(bx1, by1)
        x0, x1 = min(x0, ax), max(x1, bx)
    x0, x1 = np.floor(x0) - margin / k, np.ceil(x1) + margin / k
    cw = int(np.ceil((x1 - x0) * k / 8) * 8)
    ch = int(round(H * k))
    offset = (-x0 * k, 0.0)
    layers = {n: warp(pieces[n].rgba, p.fit.matrix(k, offset), (cw, ch)) for n, p in placements.items()}
    return layers, (cw, ch), offset


def apply_adjustments(placements: Dict[str, Placement], adjust: dict) -> List[str]:
    """Manual nudges in reference px, e.g. {"mouth close": {"dx": 0, "dy": 5}} (art/parts/adjust.json)."""
    notes = []
    for name, d in adjust.items():
        if name.startswith("_") or name not in placements:
            continue
        p = placements[name]
        p.fit = Fit(p.fit.s * float(d.get("scale", 1.0)), p.fit.tx + float(d.get("dx", 0)), p.fit.ty + float(d.get("dy", 0)), p.fit.score, p.fit.visible, p.fit.on_background, p.fit.method, p.fit.total)
        p.notes.append(f"adjusted by hand: {d}")
        notes.append(f"{name}: adjusted {d}")
    return notes


def assemble(raw_dir: Path, ref_path: Path, k: float = 2.0, log=print, adjust: Optional[dict] = None) -> Assembly:
    import json

    from PIL import Image

    ref = np.asarray(Image.open(ref_path).convert("RGB"))
    pieces, notes = build_pieces(raw_dir)
    placements, pnotes = place(pieces, ref, log=log)
    if adjust is None:
        f = Path(raw_dir).parent / "adjust.json"
        adjust = json.loads(f.read_text()) if f.exists() else {}
    pnotes += apply_adjustments(placements, adjust)
    layers, size, offset = render(pieces, placements, (ref.shape[1], ref.shape[0]), k)
    order = [n for n in ORDER if n in layers]
    return Assembly(size, k, offset, layers, order, placements, notes + pnotes)


def write_psd(asm: Assembly, path: Path) -> None:
    from .common import crop_to_content
    from .psd_writer import Layer
    from .psd_writer import write_psd as _write

    items = []
    for n in asm.order:
        img, left, top = crop_to_content(asm.layers[n])
        if img.size:
            items.append(Layer(n, img, left, top, clipped=n in CLIPPED))
    _write(path, asm.canvas[0], asm.canvas[1], items)


def report(asm: Assembly) -> dict:
    out = {"canvas": list(asm.canvas), "canvas_per_reference_px": asm.k, "reference_offset": list(asm.offset), "layers": [], "notes": asm.notes,
           "clipping": CLIPPED, "states": list(STATES)}
    for n in asm.order:
        p = asm.placements[n]
        out["layers"].append({
            "name": n,
            "placement": p.method,
            "scale_drawing_to_canvas": round(p.fit.s * asm.k, 3),
            "visible_in_reference": round(p.fit.visible, 3) if p.method.startswith("matched") else None,
            "match_mse": round(p.fit.score, 1) if p.method.startswith("matched") else None,
            "needs_review": p.method.startswith("rule"),
            "notes": p.notes,
        })
    return out
