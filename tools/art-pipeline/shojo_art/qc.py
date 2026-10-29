"""Per-layer quality checks that flag bad layers instead of accepting them.

`validate` only proves the layers composite back into the source, which any copy of the
visible pixels achieves. These checks look at what a rig will actually expose:

- empty / fragmented layers (a part scattered over many islands is a segmentation error);
- hard 0/255 edges (staircase outlines, colour fringes when the part moves);
- part sanity for parts with a known look (lashes are dark, eye whites bright, …);
- reconstruction quality: hidden pixels (covered by layers above) are compared with the
  visible pixels of the same layer. Far less detail than the visible part means smearing
  or blur; near-zero variance over a large area means a flat colour patch;
- motion reveal: each layer is shifted as a rig would move it and the composite is
  checked for holes (transparent pixels inside the character) that the layers behind fail
  to cover.

Every layer gets "pass", "warn" or "fail" with reasons. Nothing here changes the layers.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

import cv2
import numpy as np
from scipy import ndimage as ndi

# Parts whose look is predictable. Each rule: (what is measured, test on hue° / sat / value,
# "min" or "max", share of the layer's solid pixels). Measured on this art: clean lashes are
# ≥ 0.75 dark with no skin; a mis-cut iris that swallowed eyelid skin is ~0.3 skin-coloured.
_DARK = ("dark line-art pixels", lambda h, s, v: v < 0.5)
_SKIN = ("skin-coloured pixels", lambda h, s, v: (h >= 4) & (h <= 30) & (s > 0.1) & (s < 0.45) & (v > 0.8))
_HAIR = ("orange hair pixels", lambda h, s, v: (h >= 8) & (h <= 32) & (s > 0.45) & (v > 0.6))
_WHITE = ("bright unsaturated pixels", lambda h, s, v: (v > 0.75) & (s < 0.25))
PART_RULES = {
    "eyelash": [(_DARK, "min", 0.65), (_SKIN, "max", 0.05)],
    "eye close": [(_DARK, "min", 0.6)],
    "mouth close": [(_DARK, "min", 0.5)],
    "irides": [(_SKIN, "max", 0.1), (_HAIR, "max", 0.05)],
    "eyewhite": [(_WHITE, "min", 0.6)],
    "pupil": [(("pixels darker than the iris", lambda h, s, v: v < 0.6), "min", 0.6)],
    "highlight": [(("bright unsaturated pixels", lambda h, s, v: (v > 0.85) & (s < 0.3)), "min", 0.6)],
}


def _rules_for(name: str):
    for key, rules in PART_RULES.items():
        if name == key or name.startswith(key + "-") or name.startswith(key + " "):
            return rules
    return []


@dataclass
class LayerQC:
    name: str
    status: str = "pass"
    reasons: List[str] = field(default_factory=list)
    metrics: Dict[str, float] = field(default_factory=dict)

    def flag(self, level: str, reason: str) -> None:
        self.reasons.append(f"{level}: {reason}")
        if level == "fail" or (level == "warn" and self.status == "pass"):
            self.status = level


def _detail(gray: np.ndarray, mask: np.ndarray) -> float:
    if mask.sum() < 30:
        return float("nan")
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    return float(lap[mask].mean())


def check_layers(layers: Dict[str, np.ndarray], order: List[str], state_layers=(), motion_px: Optional[int] = None, generated=(), rule_placed=(),
                 content_rules: bool = True) -> Dict[str, LayerQC]:
    """`layers`: name → canvas-sized RGBA uint8, `order` front-most first.
    `state_layers` (closed eyes, open mouth) are checked but kept out of the neutral pose.
    `generated` layers were drawn by the pipeline rather than taken from the artwork.
    content_rules=False skips the part-content rules, which detect mis-cuts in a flattened
    picture; separately drawn parts legitimately break them (a lash drawing with lid
    shading, an orange iris)."""
    H, W = next(iter(layers.values())).shape[:2]
    motion_px = motion_px or max(4, int(0.015 * max(H, W)))
    neutral = [n for n in order if n not in state_layers]
    alphas = {n: layers[n][..., 3].astype(np.float32) / 255 for n in order}
    # Coverage by everything above each layer (in the neutral pose).
    above = {}
    acc = np.zeros((H, W), np.float32)
    for n in neutral:
        above[n] = acc.copy()
        acc = acc + alphas[n] * (1 - acc)
    silhouette = acc > 0.5
    out: Dict[str, LayerQC] = {}
    for n in order:
        q = LayerQC(n)
        out[n] = q
        a = layers[n][..., 3]
        solid = a >= 128
        area = int(solid.sum())
        q.metrics["area"] = area
        if area == 0:
            q.flag("fail", "empty layer")
            continue
        if n in generated:
            q.flag("warn", "synthetic: drawn by the pipeline, not taken from your artwork; review it")
        if n in rule_placed:
            q.flag("warn", "placed by proportion (not visible in the reference): review its position")
        if area < 0.0002 * H * W:
            q.flag("warn", f"only {area} px: probably a fragment of the part, not all of it")
        rgb = layers[n][..., :3]
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV_FULL).astype(np.float32) / 255
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)

        lab, k = ndi.label(solid)
        sizes = np.sort(ndi.sum(solid, lab, range(1, k + 1)))[::-1] if k else np.array([])
        sig = int((sizes > max(40, 0.03 * area)).sum())
        q.metrics["islands"] = sig
        if sig > 4:
            q.flag("warn", f"{sig} separate pieces: likely mis-segmented")

        edge = solid & ~ndi.binary_erosion(solid)
        soft = (a > 0) & (a < 250)
        ratio = float(soft.sum()) / max(1, int(edge.sum()))
        q.metrics["soft_edge_ratio"] = round(ratio, 3)
        if edge.sum() > 50 and ratio < 0.2:
            q.flag("warn", "hard 0/255 edges: jagged outline and colour fringe when it moves")

        hue = hsv[..., 0][solid] * 360
        for (desc, test), kind, limit in (_rules_for(n) if content_rules else []):
            share = float(test(hue, hsv[..., 1][solid], hsv[..., 2][solid]).mean())
            q.metrics[desc] = round(share, 3)
            if (kind == "min" and share < limit) or (kind == "max" and share > limit):
                q.flag("fail", f"{share*100:.0f}% {desc} ({'need at least' if kind == 'min' else 'allow at most'} {limit*100:.0f}%): wrong pixels in this part")

        if n in above:
            hidden = solid & (above[n] > 0.5)
            visible = solid & (above[n] < 0.05)
            q.metrics["hidden_px"] = int(hidden.sum())
            if hidden.sum() > 200 and visible.sum() > 200:
                dv, dh = _detail(gray, ndi.binary_erosion(visible, iterations=2)), _detail(gray, ndi.binary_erosion(hidden, iterations=2))
                q.metrics["detail_visible"], q.metrics["detail_hidden"] = round(dv, 2), round(dh, 2)
                smooth_by_nature = n.startswith("eyewhite")  # a correct eye white behind the iris is smooth
                if dv > 3 and dh < 0.35 * dv and not smooth_by_nature:
                    q.flag("fail", f"reconstructed area has {dh / dv * 100:.0f}% of the visible detail: smeared or blurred fill")
                std = float(rgb[hidden].std(0).mean())
                if hidden.sum() > 400 and std < 2.0 and float(rgb[visible].std(0).mean()) > 8:
                    q.flag("fail", "reconstructed area is a flat colour patch")

    # Motion reveal: move each layer like a rig would and look for holes behind it.
    below = {}
    acc_b = np.zeros((H, W), np.float32)
    for n in reversed(neutral):
        below[n] = acc_b.copy()
        acc_b = alphas[n] + acc_b * (1 - alphas[n])
    for n in neutral:
        moved = 0
        # Only gaps inside what the other layers enclose count: a part at the outline (a wing,
        # an outer lock) leaves its own old place empty when it moves, which is fine.
        others = above[n] + (1 - above[n]) * below[n]
        enclosed = ndi.binary_fill_holes(others > 0.5)
        for dx, dy in ((motion_px, 0), (-motion_px, 0), (0, motion_px)):
            al = ndi.shift(alphas[n], (dy, dx), order=0, mode="constant")
            total = above[n] + (1 - above[n]) * (al + (1 - al) * below[n])
            moved = max(moved, int((silhouette & enclosed & (total < 0.5)).sum()))
        out[n].metrics["motion_holes_px"] = moved
        # judged against the layer's own size: a big hair layer leaving a sliver at the
        # outline is not the same as a lock with nothing reconstructed behind it
        rel = moved / max(1.0, float((alphas[n] > 0.5).sum()))
        out[n].metrics["motion_holes_share"] = round(rel, 4)
        if moved > 0.0002 * H * W and rel > 0.02:
            out[n].flag("fail", f"moving it {motion_px}px reveals {moved} px of nothing ({rel * 100:.1f}% of its size): the layers behind are not reconstructed")
        elif moved > 0.0002 * H * W and rel > 0.003:
            out[n].flag("warn", f"moving it {motion_px}px opens {moved} px of small gaps at its outline ({rel * 100:.1f}% of its size): add overlap or limit its motion when rigging")
    return out


def summary(results: Dict[str, LayerQC]) -> dict:
    counts = {s: sum(1 for q in results.values() if q.status == s) for s in ("pass", "warn", "fail")}
    return {"counts": counts, "layers": {n: {"status": q.status, "reasons": q.reasons, "metrics": q.metrics} for n, q in results.items()}}
