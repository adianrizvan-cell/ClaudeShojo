"""Animate a layered PSD to check its layers hold up when they move apart.

This is a LAYER PREVIEW, not a Live2D rig: each layer only gets rigid transforms
(rotation, parallax shift, swaps for blink/mouth). See shojo_art/motion.py.

    python tools/art-pipeline/scripts/layer_motion_preview.py --psd art/work/pipeline/claude-chan_bust_layers.psd --out preview.mp4
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/art-pipeline"))
from shojo_art.motion import render  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--psd", type=Path, default=ROOT / "art/work/pipeline/claude-chan_bust_layers.psd")
    ap.add_argument("--out", type=Path, default=ROOT / "art/parts/motion_preview.mp4")
    ap.add_argument("--seconds", type=float, default=8.0)
    ap.add_argument("--height", type=int, default=720)
    args = ap.parse_args()
    info = render(args.psd, args.out, seconds=args.seconds, height=args.height)
    print(f"wrote {args.out} ({info['frames']} frames, {info['size'][0]}x{info['size'][1]})")


if __name__ == "__main__":
    main()
