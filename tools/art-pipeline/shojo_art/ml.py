"""Learned models run through OpenCV DNN (CPU on Linux and macOS; no torch needed).

- `ZooLama`: LaMa inpainting (OpenCV Zoo export, fixed 512×512 input). Each hidden region
  is inpainted in a window that includes surrounding visible context; only the hidden
  pixels are replaced, so visible artwork is never altered.
- `EfficientSAM`: promptable segmentation (points with labels; a box is two points
  labelled 2 and 3, as in SAM/EfficientSAM).

Both follow the pre/post-processing of the OpenCV Zoo reference wrappers. The weights
must be fetched first (`python -m shojo_art models fetch lama-zoo|efficientsam-ti`).
"""
from __future__ import annotations

from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import cv2
import numpy as np
from scipy import ndimage as ndi

from . import models

LAMA_SIZE = 512


def _load(model_id: str, root=None):
    entry = models.load_registry()[model_id]
    path = models.model_path(model_id, entry["files"][0]["name"], root)
    st = models.status(model_id, root=root)
    if st != "verified":
        raise models.ModelError(f"{model_id} weights are {st}: python -m shojo_art models fetch {model_id}")
    return cv2.dnn.readNetFromONNX(str(path))


class ZooLama:
    name = "lama-zoo"

    def __init__(self, net=None, root=None, context: float = 1.0):
        self.net = net if net is not None else _load("lama-zoo", root)
        self.context = context  # window = region size × (1 + 2·context)

    def _run(self, window: np.ndarray, mask: np.ndarray) -> np.ndarray:
        h, w = window.shape[:2]
        img = cv2.resize(window, (LAMA_SIZE, LAMA_SIZE), interpolation=cv2.INTER_AREA if max(h, w) > LAMA_SIZE else cv2.INTER_CUBIC)
        m = cv2.resize(mask.astype(np.uint8) * 255, (LAMA_SIZE, LAMA_SIZE), interpolation=cv2.INTER_NEAREST)
        self.net.setInput(cv2.dnn.blobFromImage(img, 1 / 255.0, (LAMA_SIZE, LAMA_SIZE), (0, 0, 0), False, False), "image")
        self.net.setInput((cv2.dnn.blobFromImage(m, 1.0, (LAMA_SIZE, LAMA_SIZE), (0,), False, False) > 0).astype(np.float32), "mask")
        out = self.net.forward()[0].transpose(1, 2, 0)
        out = np.clip(out, 0, 255).astype(np.uint8)
        return cv2.resize(out, (w, h), interpolation=cv2.INTER_AREA if max(h, w) < LAMA_SIZE else cv2.INTER_CUBIC)

    def __call__(self, rgb: np.ndarray, known: np.ndarray, region: np.ndarray) -> np.ndarray:
        """Same contract as the other inpainters: fill `region & ~known`, keep everything else."""
        out = rgb.copy()
        todo = region & ~known
        if not todo.any():
            return out
        H, W = todo.shape
        lab, n = ndi.label(ndi.binary_dilation(todo, iterations=3))
        for sl in ndi.find_objects(lab):
            y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
            side = max(y1 - y0, x1 - x0)
            pad = int(side * self.context) + 16
            cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
            half = side // 2 + pad
            wy0, wy1 = max(0, cy - half), min(H, cy + half)
            wx0, wx1 = max(0, cx - half), min(W, cx + half)
            win = out[wy0:wy1, wx0:wx1]
            t = todo[wy0:wy1, wx0:wx1]
            # Context outside the part is neutralised to the part's mean colour, as for the
            # classical fill, so colour from unrelated parts doesn't leak in.
            k = known[wy0:wy1, wx0:wx1] | region[wy0:wy1, wx0:wx1] & ~t
            ctx = win.copy()
            if k.any():
                ctx[~k & ~t] = win[k].mean(0)
            filled = self._run(ctx, t)
            win[t] = filled[t]
        return out


class EfficientSAM:
    name = "efficientsam"
    size = 1024
    max_points = 6

    def __init__(self, net=None, root=None):
        self.net = net if net is not None else _load("efficientsam-ti", root)

    def segment(self, rgb: np.ndarray, points: Sequence[Tuple[float, float]], labels: Sequence[int]) -> Tuple[np.ndarray, float]:
        """Best mask (bool, image size) and its predicted IoU. labels: 1 = inside, 0 = outside,
        2/3 = box top-left/bottom-right."""
        if not 0 < len(points) <= self.max_points:
            raise ValueError(f"1–{self.max_points} prompt points")
        H, W = rgb.shape[:2]
        img = cv2.resize(rgb, (self.size, self.size)).astype(np.float32) / 255.0
        pts = np.zeros((self.max_points, 2), np.float32)
        lab = np.full((self.max_points, 1), -1, np.float32)
        for i, ((x, y), l) in enumerate(zip(points, labels)):
            pts[i] = (x * self.size / W, y * self.size / H)
            lab[i] = l
        self.net.setInput(cv2.dnn.blobFromImage(img), "batched_images")
        self.net.setInput(pts[None, None], "batched_point_coords")
        self.net.setInput(lab[None, None], "batched_point_labels")
        masks, ious = self.net.forward(["output_masks", "iou_predictions"])
        best = int(np.argmax(ious[0, 0]))
        logits = masks[0, 0, best].astype(np.float32)
        mask = cv2.resize(logits, (W, H), interpolation=cv2.INTER_LINEAR) >= 0
        return mask, float(ious[0, 0, best])


def available(model_id: str, root=None) -> Optional[str]:
    """None when usable, else the reason."""
    st = models.status(model_id, root=root)
    return None if st == "verified" else f"{model_id} weights are {st}: python -m shojo_art models fetch {model_id}"
