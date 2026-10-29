"""Minimal layered PSD writer (8-bit RGB, per-layer transparency, nested groups).

Written because the common Python options either drop per-layer alpha on write
(psd-tools 1.26) or need a native extension for compression (pytoshop). Output is
uncompressed (raw) and verified by tests with psd-tools as an independent reader.
Layout follows Adobe's "Photoshop File Formats Specification".
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import BinaryIO, List, Optional, Union

import numpy as np


@dataclass
class Layer:
    name: str
    image: Optional[np.ndarray] = None  # (h, w, 4) uint8 RGBA, or None for an empty layer
    left: int = 0
    top: int = 0
    visible: bool = True
    opacity: int = 255
    clipped: bool = False  # clipping mask: shown only where the layer below it is


@dataclass
class Group:
    name: str
    children: List["Item"] = field(default_factory=list)  # top → bottom
    visible: bool = True
    open: bool = True


Item = Union[Layer, Group]


def _pascal(name: str) -> bytes:
    raw = name.encode("ascii", "replace")[:255]
    data = bytes([len(raw)]) + raw
    pad = (4 - len(data) % 4) % 4
    return data + b"\0" * pad


def _tagged(key: bytes, payload: bytes) -> bytes:
    if len(payload) % 2:
        payload += b"\0"
    return b"8BIM" + key + struct.pack(">I", len(payload)) + payload


def _unicode_name(name: str) -> bytes:
    utf16 = name.encode("utf-16-be")
    return _tagged(b"luni", struct.pack(">I", len(utf16) // 2) + utf16)


# Blending ranges: gray + 3 channels, each source and destination = black 0..0, white 255..255.
_BLEND_RANGES = (b"\x00\x00\xff\xff" * 2) * 4


@dataclass
class _Record:
    name: str
    top: int
    left: int
    bottom: int
    right: int
    channels: List[tuple]  # (channel id, raw bytes)
    visible: bool
    opacity: int
    blend: bytes = b"norm"
    section: Optional[int] = None  # 1 open folder, 2 closed folder, 3 divider
    clipped: bool = False


def _layer_record(layer: Layer) -> _Record:
    img = layer.image
    if img is None or img.size == 0:
        chans = [(cid, b"") for cid in (-1, 0, 1, 2)]
        return _Record(layer.name, 0, 0, 0, 0, chans, layer.visible, layer.opacity, clipped=layer.clipped)
    if img.ndim != 3 or img.shape[2] != 4 or img.dtype != np.uint8:
        raise ValueError(f"layer {layer.name!r}: expected (h, w, 4) uint8 RGBA")
    h, w = img.shape[:2]
    chans = [(-1, img[..., 3].tobytes()), (0, img[..., 0].tobytes()), (1, img[..., 1].tobytes()), (2, img[..., 2].tobytes())]
    return _Record(layer.name, layer.top, layer.left, layer.top + h, layer.left + w, chans, layer.visible, layer.opacity, clipped=layer.clipped)


def _flatten(items: List[Item]) -> List[_Record]:
    """PSD stores layers bottom → top; a group is [divider, children..., group header]."""
    out: List[_Record] = []
    for item in reversed(items):
        if isinstance(item, Group):
            out.append(_Record("</Layer group>", 0, 0, 0, 0, [(c, b"") for c in (-1, 0, 1, 2)], True, 255, section=3))
            out.extend(_flatten(item.children))
            out.append(
                _Record(item.name, 0, 0, 0, 0, [(c, b"") for c in (-1, 0, 1, 2)], item.visible, 255, blend=b"pass", section=1 if item.open else 2)
            )
        else:
            out.append(_layer_record(item))
    return out


def _encode_record(r: _Record) -> bytes:
    b = struct.pack(">iiii", r.top, r.left, r.bottom, r.right)
    b += struct.pack(">H", len(r.channels))
    for cid, data in r.channels:
        b += struct.pack(">hI", cid, len(data) + 2)  # +2 for the compression field
    flags = 0x08  # bit 3: bit 4 is meaningful
    if not r.visible:
        flags |= 0x02  # bit 1 set = hidden
    if r.section in (1, 2, 3):
        flags |= 0x10  # pixel data irrelevant (group records)
    b += b"8BIM" + r.blend + struct.pack(">BBBB", r.opacity, 1 if r.clipped else 0, flags, 0)
    extra = struct.pack(">I", 0)  # no layer mask
    extra += struct.pack(">I", len(_BLEND_RANGES)) + _BLEND_RANGES
    extra += _pascal(r.name)
    extra += _unicode_name(r.name)
    if r.section is not None:
        extra += _tagged(b"lsct", struct.pack(">I", r.section) + b"8BIM" + r.blend)
    return b + struct.pack(">I", len(extra)) + extra


def composite(width: int, height: int, items: List[Item], background=(255, 255, 255)) -> np.ndarray:
    """Alpha-composite visible layers (respecting group visibility) over a solid background."""
    canvas = np.empty((height, width, 3), np.float32)
    canvas[:] = background

    base = np.zeros((height, width), np.float32)  # alpha of the last unclipped layer (clip base)

    def draw(items_: List[Item]) -> None:
        nonlocal base
        for item in reversed(items_):  # bottom first
            if not item.visible:
                continue
            if isinstance(item, Group):
                draw(item.children)
                continue
            img = item.image
            if img is None or img.size == 0:
                if not item.clipped:
                    base = np.zeros((height, width), np.float32)
                continue
            h, w = img.shape[:2]
            x0, y0 = max(item.left, 0), max(item.top, 0)
            x1, y1 = min(item.left + w, width), min(item.top + h, height)
            if x0 >= x1 or y0 >= y1:
                continue
            src = img[y0 - item.top : y1 - item.top, x0 - item.left : x1 - item.left].astype(np.float32)
            a = src[..., 3:4] / 255.0 * (item.opacity / 255.0)
            if item.clipped:
                a = a * base[y0:y1, x0:x1, None]
            else:
                base = np.zeros((height, width), np.float32)
                base[y0:y1, x0:x1] = a[..., 0]
            canvas[y0:y1, x0:x1] = src[..., :3] * a + canvas[y0:y1, x0:x1] * (1 - a)

    draw(items)
    return np.clip(canvas + 0.5, 0, 255).astype(np.uint8)


def write_psd(path: Union[str, Path], width: int, height: int, items: List[Item]) -> None:
    """Write `items` (top → bottom, groups allowed) as an RGB 8-bit PSD."""
    if not (1 <= width <= 30000 and 1 <= height <= 30000):
        raise ValueError("PSD dimensions must be 1..30000")
    records = _flatten(items)
    with open(path, "wb") as f:
        _write(f, width, height, records, composite(width, height, items))


def _write(f: BinaryIO, width: int, height: int, records: List[_Record], merged: np.ndarray) -> None:
    f.write(b"8BPS" + struct.pack(">H", 1) + b"\0" * 6 + struct.pack(">HIIHH", 3, height, width, 8, 3))
    f.write(struct.pack(">I", 0))  # color mode data
    f.write(struct.pack(">I", 0))  # image resources

    layer_info = struct.pack(">h", len(records))
    layer_info += b"".join(_encode_record(r) for r in records)
    for r in records:
        for _, data in r.channels:
            layer_info += struct.pack(">H", 0) + data  # raw
    if len(layer_info) % 2:
        layer_info += b"\0"
    lm = struct.pack(">I", len(layer_info)) + layer_info + struct.pack(">I", 0)  # + empty global mask info
    f.write(struct.pack(">I", len(lm)) + lm)

    f.write(struct.pack(">H", 0))  # merged image: raw, planar
    for c in range(3):
        f.write(np.ascontiguousarray(merged[..., c]).tobytes())
