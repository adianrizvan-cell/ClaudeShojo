---
title: Assembling the character from drawn parts
date: 2026-10-29
tags: [art, pipeline, psd]
---

# Assembling the character from drawn parts

Up: [Claude Shojo notes](README.md)

## What went in

Eleven separately drawn parts in [`art/parts/raw/`](../art/parts/raw/): front hair, back hair, face, open eyes, closed eyes, eyebrows, closed mouth, open mouth, horns, body, wings. The wings came on a baked-in grey checkerboard, the rest on white. The composition target is the reference bust, `art/source/claude-chan_bust.webp`.

## What the pipeline does

`python -m shojo_art pipeline art/source/claude-chan_bust.webp` (in `tools/art-pipeline`) runs audit → decompose → preview → validate → qc → export → motion → rig. The `parts` provider:

1. **Cuts each drawing out** (`shojo_art/cutout.py`): background flood-fill from the border, then alpha on the outline by colour unmixing (c = a·F + (1−a)·B) so edges stay soft without white fringes. The checkerboard is detected as its own background.
2. **Splits parts into rig layers** (`parts.py`, `eyes.py`): left/right halves, eye white / iris / lashes per eye (the hidden part of the iris is filled in), neck vs. clothing.
3. **Places every layer on the reference** (`align.py`, `assemble.py`): an occlusion-aware search for scale and position against the reference, a silhouette fit for the back hair, and proportions for the eyebrows and open mouth (hidden in the reference, flagged for review).
4. **Writes a layered PSD** (2208×2048, 21 layers, irises clipped by the eye whites) with See-through layer names, plus QC and a motion preview.

Result: 93.6% coverage of the reference, QC 16 pass / 5 warn / 0 fail.

## Adjustments made at your request

- Mouth lowered 5 reference px: [`art/parts/adjust.json`](../art/parts/adjust.json) (edit and rerun to nudge any layer).
- White paper slivers trapped between hair strands removed (pocket cleanup on both hair layers).

## Known limits

The back-hair drawing has no long outer strands, so about a third of that hair in the reference isn't covered. Hair and body drawings are 1024 px placed at 2×.

Related: [Rigging with PSD2Live in GitHub Actions](2026-10-29-rigging-psd2live-ci.md), [`art/parts/README.md`](../art/parts/README.md), [`docs/ART_PIPELINE.md`](../docs/ART_PIPELINE.md)
