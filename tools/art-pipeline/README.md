# shojo_art — art pipeline tools

Python helpers for turning the Claude-chan design image into a Live2D-ready layered PSD. They automate the measurable, mechanical parts. They do **not** draw missing art, reconstruct hidden areas well enough on their own, or rig anything. The full workflow is in [`docs/ART_PIPELINE.md`](../../docs/ART_PIPELINE.md).

```bash
cd tools/art-pipeline
python3 -m venv .venv && source .venv/bin/activate      # macOS: python3 from Homebrew or python.org
pip install -r requirements.txt
```

| Command | What it does |
|---|---|
| `python -m shojo_art audit IMAGE [--out art/audit]` | Resolution, transparency, background type (border-connected matting), figure cropped by the frame, recommended upscale. Writes JSON and an overview PNG. |
| `python -m shojo_art scaffold IMAGE --out scaffold.psd` | Empty PSD with the full target structure (`layer_manifest.json`): every layer as a hidden `TODO …` slot in the right group, plus the image as a reference layer. Start here for manual separation. |
| `python -m shojo_art organize DECOMP.psd --source IMG [--hires IMG_4K] --out organized.psd` | Converts an automatic decomposition (See-through PSD) into the target structure: renames, groups, splits L/R, and re-takes visible pixels from the hi-res original. Missing parts become `TODO` layers; unknown layers go to `_Unsorted`. |
| `python -m shojo_art validate FINAL.psd [--json]` | Pre-Cubism gate: required parts present, no TODO/reference layers left, no enclosed holes in solid parts (unreconstructed areas), canvas ≥ 3000 px, no baked background. Exit code 1 on errors. |

Run from the repository root with `PYTHONPATH=tools/art-pipeline python -m shojo_art …`, or `cd` here first.

`scripts/annotate_bust.py` regenerates `art/audit/claude-chan_bust_separation-plan.png` and the palette swatch.

PSDs are written by a small built-in writer (`shojo_art/psd_writer.py`: 8-bit RGB, per-layer alpha, groups, Unicode names, uncompressed) because psd-tools 1.26 drops layer alpha on write. Reading uses psd-tools.

Tests: `pytest` (11 tests, including the audit on the real source art).
