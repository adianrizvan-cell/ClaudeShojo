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
| `python -m shojo_art decompose IMAGE --out auto.psd [--scale 2] [--preview DIR]` | **Automatic decomposition**, no GPU or model weights (classical computer vision, about 45 s on CPU). Finds face, eyes (via catchlights), mouth, neck, horns, wings and torso. Splits hair into bangs, back hair and individual side locks along the line art, inpaints occluded areas inside each part's shape, and **generates** the missing open-mouth and closed-eye drawings. Writes a flat PSD named for See-through / PSD2Live (`front hair 2-l`, `irides-r`, `mouth open`, …). Works on clean, front-facing, cel-shaded busts; it raises a clear error when it can't find a landmark rather than guessing. |
| `python -m shojo_art validate FINAL.psd [--manifest M] [--source IMAGE] [--json]` | Pre-Cubism gate: required parts present, no TODO/reference layers left, no enclosed holes in solid parts (unreconstructed areas), canvas size, no baked background. With `--source` it also checks **actual pixel content**: the composited layers must reproduce the source (coverage, mean colour error, spill), plus per-layer halos, stray specks and semi-transparent haze. Exit code 1 on errors. |

| `python -m shojo_art pipeline IMAGE [--work DIR] [--providers see-through,classical]` | **Resumable runner**: audit → decompose (provider fallback, content gate, matted edges, `--inpainter auto`) → preview → validate → **qc** (per-layer pass/warn/fail, QC sheet) → **export** (full-canvas PNGs, PSD, `manifest.json`) → rig (blocked while any layer fails QC, or until PSD2Live is approved). State, output hashes and errors are in `DIR/state.json`. Re-runs skip finished stages, and cache keys include the code version. Exit codes: 0 done, 1 failed, 3 blocked. |
| `python -m shojo_art pipeline IMAGE --parts DIR` | Use separately drawn parts (one image per part; default `art/parts/raw` next to the source). They are cut out, split into rig layers (eye white / iris / lashes, L/R, neck) and placed on IMAGE's composition. See `art/parts/README.md`. |
| `python -m shojo_art providers` | Which decomposers, inpainters and state generators can run here, and how far each is tested. |
| `python -m shojo_art models list` / `models fetch ID [--trust-on-first-use]` | Optional AI weights from `models.json`: licence, macOS notes, hash-verified download into `~/.cache/claude-shojo/models`. |

Run from the repository root with `PYTHONPATH=tools/art-pipeline python -m shojo_art …`, or `cd` here first.

`scripts/annotate_bust.py` regenerates `art/audit/claude-chan_bust_separation-plan.png` and the palette swatch.

PSDs are written by a small built-in writer (`shojo_art/psd_writer.py`: 8-bit RGB, per-layer alpha, groups, Unicode names, uncompressed) because psd-tools 1.26 drops layer alpha on write. Reading uses psd-tools.

Use `--manifest layer_manifest_psd2live.json` for PSDs made by `decompose`.

Tests: `pytest` (44 tests: drawn-part cutouts (white, overlay, checkerboard), eye splitting and full assembly on the real drawings, occlusion-aware matching, PSD clipping masks, motion preview, QC rules, edge matting, the LaMa/EfficientSAM adapters with fake networks, decomposition and content validation of the real source art, provider fallback, stage recovery and resume, weight hash verification, the external-inpainter adapter).
