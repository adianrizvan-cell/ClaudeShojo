# Claude-chan, assembled from separately drawn parts

`raw/` holds one drawing per part, as you made them. The pipeline cuts each one out, splits it into rig layers, places it on the composition of `art/source/claude-chan_bust.webp`, and writes a layered PSD plus the files below. To change a part, replace its drawing (same file name) and rerun:

```bash
PYTHONPATH=tools/art-pipeline python -m shojo_art pipeline art/source/claude-chan_bust.webp
```

| Drawing (`raw/`) | Background | Becomes |
|---|---|---|
| `front_hair.jpg` | white | `front hair` |
| `back_hair.jpg` | white | `back hair` |
| `face.jpg` | white | `face` (with ears) |
| `eyes_open.jpg` | white | `eyewhite-l/-r`, `irides-l/-r` (full iris disc, clipped by the eye white), `eyelash-l/-r` (lashes + lid shading) |
| `eyes_closed.jpg` | white | `eye close-l/-r` |
| `eyebrows.jpg` | white | `eyebrow-l/-r` |
| `mouth_closed.jpg` / `mouth_open.jpg` | white | `mouth close` / `mouth open` |
| `horns.jpg` | white | `headwear-l/-r` |
| `body.jpg` | white | `neck`, `topwear` |
| `wings.jpg` | grey checkerboard (baked in) | `wings-l/-r` |

`-l` is the character's own left, i.e. the viewer's right.

**`layers/`**: 21 full-canvas transparent PNGs (2208×2048, all in the same coordinates) and `manifest.json`. The manifest gives the order (front first), bounding boxes, QC verdicts and reasons.

**`preview/`**
- `assembled_vs_reference.png`: your reference next to the assembled layers.
- `qc_sheet.png` / `qc.json`: per-layer checks.
- `layer_sheet.png`: every layer on its own.
- `motion_preview.mp4`: rigid layer motion, **not a Live2D rig**.
- `assembly_report.json`: how each layer was placed and at what scale.

## How each layer was placed
- **Matched to your reference** (scale and position found automatically): front hair and body, which were already drawn on the reference canvas at scale 1; eyes; closed mouth; face; horns; wings.
- **Same drawing layout:** the closed eyes reuse the open eyes' placement, since they were drawn on the same layout.
- **Silhouette fit:** the back hair. It's mostly hidden, and lit differently from the shadowed hair in the reference. It is scaled uniformly (1.8×, no stretching) so its crown stays under the front hair and it covers most of the long hair visible beside the arms.
- **By proportion; please review:** the eyebrows (hidden under the bangs in the reference) and the open mouth (drawn at twice the smile's width; placed at the smile's width).
- **Your adjustments** (`adjust.json`, reference px, applied after placement): mouth lowered 5 px. Edit the file and rerun to nudge any layer.

## Known limits
- The reference shows long outer strands down to the bottom edge. The back-hair drawing is a back view without them, so about a third of that hair isn't covered.
- The hair and body drawings are 1024 px and are placed at 2× for a 2048 px canvas: more pixels, not more detail.
- Moving the front or back hair 1.5% of the canvas opens small gaps at the outline (QC warning). Add overlap or limit their motion when rigging.
- **Not rigged yet.** The `.moc3` the app loads needs PSD2Live (approval pending, see `docs/PSD2LIVE.md`) or Cubism Editor.
