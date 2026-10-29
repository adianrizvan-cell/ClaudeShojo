"""App and tray icons from art/icon/lollipop.png (the same sticker cut-out as the emotes).

    python3 tools/art-pipeline/scripts/make_icon.py
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from make_emotes import ROOT, finish, sticker  # noqa: E402


def main() -> None:
    rgb = np.asarray(Image.open(ROOT / "art/icon/lollipop.png").convert("RGB"))
    cut = sticker(rgb)
    # App icon: the whole sticker with a little margin (macOS draws icons edge to edge).
    big = finish(cut, 920)
    icon = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    icon.alpha_composite(big, (52, 52))
    icon.save(ROOT / "resources/icon.png", optimize=True)
    # Tray: at ~20 px only a face reads, so crop her head (hat to chin).
    h, w = rgb.shape[:2]
    m = int(round(48 * max(h, w) / 1024))  # sticker() pads by this much
    face = cut[m + int(0.02 * h) : m + int(0.66 * h), m + int(0.17 * w) : m + int(0.83 * w)]
    finish(face, 64).save(ROOT / "resources/tray.png", optimize=True)
    print("resources/icon.png 1024x1024, resources/tray.png 64x64")


if __name__ == "__main__":
    main()
