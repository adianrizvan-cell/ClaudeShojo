# Layer decomposition: audit, verified tools, plan

> **Update:** separately drawn parts now exist for this character, and the pipeline assembles them (`parts` provider, [ART_PIPELINE.md §6](ART_PIPELINE.md)). This audit covers the fallback path: cutting layers out of a single flat image.

Status, 28 Oct 2026: **no layer set is rig-ready, and no rig exists.** The pipeline now says so itself. QC fails 15 of 25 layers and the `rig` stage refuses to run.

Evidence images are in [`art/decomposition/audit/`](../art/decomposition/audit/).

## 1. Audit of the current (classical) decomposition

The earlier `validate` reported "READY": 99.9% coverage, 0.8/255 mean error. That check only proves the layers composite back into the source, which any copy of the visible pixels achieves. It said nothing about whether the parts are the right parts, or whether they hold up when they move. **That verdict was misleading.** It has been replaced by the QC stage below.

| Symptom | Root cause (measured) | Evidence |
|---|---|---|
| Jagged outlines | Every layer had **binary alpha** (2 alpha levels). Anti-aliased edge pixels of the flattened art were kept at full opacity. | `01`, `02` |
| Light/dark fringes when parts move | 1) Mixed edge colours (part + neighbour) stayed in the layer. 2) The ×2 Lanczos upscale also blended in the colour stored under transparent pixels, which was the neighbouring part's colour. | `02`, `04` |
| Broken eye lines | Visible parts were cut by **geometric priors** (iris ellipse, eye-white hull) plus HSV thresholds. The left "iris" layer is ~30% eyelid skin. The "eyelash" layer holds skin and hair. The mouth line kept only its two ends (46 px); the middle stayed in the face layer. | `01` |
| Smearing | Hidden areas were filled with **OpenCV Telea** (diffusion). On hair, cloth folds and wing veins every classical method smears or tiles. Benchmark on regions where the truth is known: Telea, FSR-fast, FSR-best and ShiftMap all fail on structured areas; only plain skin reconstructs acceptably. | `03` |
| Artificial look | Face skin was refilled with a **Gaussian blur**; eye whites with one **flat median colour**; back hair cut by a straight polygon. Closed eyes and open mouth were **drawn procedurally**. | `01`, `02` |
| Holes when parts move | Layers behind hair locks, horns and wings are not reconstructed far enough. Moving a lock 30 px reveals up to 8,500 px of nothing. | `06` |

**Why more heuristics won't fix it.** The source is 1024 px with lossy WebP compression, and the eyes are ~80 px wide. The orange iris, orange hair and skin share hues. A marker-controlled watershed on line-art strength was tried (`05`). It is better than ellipses, but it still floods the orange iris into hair. Segmentation at the quality you want needs a learned model.

## 2. Tools evaluated (verified 28 Oct 2026)

| Tool | What it does | Licence | Weights / where | Hardware | Apple Silicon | Reachable from this session |
|---|---|---|---|---|---|---|
| **See-through** (shitagaki-lab) | Anime illustration → up to 23 semantic layers with inpainted hidden areas, PSD output | Apache-2.0 code; check each weight card | Hugging Face: `layerdifforg/seethroughv0.0.2_layerdiff3d`, `24yearsold/seethroughv0.0.1_marigold`, `24yearsold/l2d_sam_iter2` | 12–16 GB VRAM at 1280 px; 8 GB with NF4 / block swap | Not documented (CUDA 12.8 / ROCm only) | **No**: Hugging Face blocked, no GPU |
| **SAM 2.1** (Meta) | Promptable segmentation, any image | Apache-2.0 | `dl.fbaipublicfiles.com` (39–224 M params) | CPU possible, GPU preferred | PyTorch MPS (no official notes) | **No**: Meta host blocked (403) |
| **EfficientSAM-Ti** (OpenCV Zoo) | SAM-family promptable segmentation, ONNX | Apache-2.0 | GitHub LFS, 48.3 MB, sha256 pinned | CPU via OpenCV DNN | CPU | **Yes**, needs your approval |
| **LaMa** (OpenCV Zoo ONNX of big-lama) | Learned inpainting, 512×512 | Apache-2.0 (trained on Places365 photos) | GitHub LFS, 92.6 MB, sha256 pinned | CPU via OpenCV DNN | CPU | **Yes**, needs your approval |
| **Anime/manga LaMa** (IOPaint) | LaMa fine-tuned on anime/manga | Apache-2.0 | GitHub release, MD5 pinned | Needs PyTorch | IOPaint `--device mps` | Weights yes; **PyTorch install no** (CPU wheel index blocked) |
| Qwen-Image-Layered | Diffusion RGBA layer decomposition | Apache-2.0 | Hugging Face | CUDA examples; ~26–40 GB unified memory | Untested | No |
| LivePortrait | Re-animates portraits (expressions) | MIT; InsightFace detector non-commercial | Hugging Face | — | Humans mode works, ~20× slower than a 4090 | No; trained on real faces |

## 3. Recommendation

1. **Best quality: See-through on a CUDA GPU** (yours, a rented one, or a friend's; renting costs money, so that's your call). It's the only verified tool built for exactly this job: anime illustration → Live2D-style layers with reconstruction. Run it locally on that machine, never through a web service. Then import its PSD with the `psd-import` provider, which applies the same QC, matting, export and resume.
2. **Best quality possible from this session: EfficientSAM-Ti + LaMa through OpenCV DNN on CPU.** About 141 MB, both Apache-2.0, sha256-pinned, no PyTorch needed.
   - Segmentation is prompted from the detected landmarks (catchlight, eye box, mouth, horn and wing anchors).
   - LaMa reconstructs only hidden pixels; visible artwork is never repainted.
   - Caveats: neither model is anime-specific. LaMa was trained on photos and may soften line art in large holes. EfficientSAM-Ti is the smallest SAM variant. QC will judge the results; nothing is accepted on trust.
3. **On your Mac without any of the above:** the classical path still runs, but QC fails it (correctly). It is a fallback and a test bed, not a deliverable.

Upscaling before segmentation (e.g. Real-ESRGAN anime, BSD-3) would help the 80 px eyes. It also needs weights and PyTorch or ncnn, so it is listed for later.

## 4. What is implemented and verified now

| Piece | State |
|---|---|
| **QC stage** (`shojo_art/qc.py`): empty, fragmented and tiny parts; hard edges; part-content rules (lashes dark, irises not skin or hair, eye whites bright…); reconstruction self-checks (detail vs. the visible part, flat patches); motion-reveal holes; synthetic layers marked | Run on the real art: 6 pass, 4 warn, **15 fail**, matching the visual audit. Unit-tested. |
| **Edge matting** (`shojo_art/matting.py`): alpha from colour unmixing c = a·F + (1−a)·B, edges matted only against parts behind | Unit-tested on a real anti-aliased edge (alpha error < 0.08); applied in the pipeline. Limited by the segmentation boundaries it is given. |
| **Alpha bleeding** before resampling (removes the upscale fringe) | In `_resize_rgba`, covered by tests |
| **Export** (`export` stage): full-canvas RGBA PNG per layer (shared coordinates), ordered PSD, `manifest.json` with order, bbox, generated flag, inpainted share, QC status and reasons, `rig_ready` | Run on the real art |
| **Rig gate**: `rig` is blocked while any layer fails QC, before PSD2Live is even considered | Run; unit-tested |
| **Model adapters** (`shojo_art/ml.py`): LaMa windowed inpainting (only hidden pixels replaced) and EfficientSAM prompting via OpenCV DNN; `--inpainter auto` uses LaMa once its weights are verified | Pre/post-processing tested with fake networks. **The real models have not run.** |
| Cache keys include the pipeline's own code hash | Unit-tested indirectly (a re-run after code changes recomputed every stage) |

One command: `python -m shojo_art pipeline art/source/claude-chan_bust.webp` (resumable; `--status` shows recorded state).

## 5. Still to build after approval (not started, so no claims)
- Landmark-prompted EfficientSAM segmentation for:
  - each eye's opening, iris, pupil and highlights;
  - upper and lower lash, and brows (if visible: the bangs cover them here);
  - the full mouth line;
  - each hair lock, horns, wings, clothing, body.
- LaMa reconstruction for every hidden region, then QC.
- Closed eyes made by warping your real upper lash down to the lower lid, instead of drawing arcs. The open-mouth interior stays a flagged synthetic layer, because it does not exist in your artwork.

## 6. Live2D rigging: what can and cannot be automated

| Step | Automatable? | With what |
|---|---|---|
| Layered PSD with correct parts | Yes (above), quality-gated | This pipeline + models |
| Art meshes, deformers, keyforms, parameters → `.moc3` | **Only with Cubism-specific tooling.** `.moc3` is a proprietary binary. | **Cubism Editor 5.1+** (desktop GUI; *Auto Generation of Deformer* for front-facing humanoids and *Auto Generation of Sway Motion*; semi-automatic, not headless), or **PSD2Live** (open-source auto-rigger that writes moc3; build needs your approval, see [PSD2LIVE.md](PSD2LIVE.md)) |
| `model3.json`, physics (`physics3.json`), expressions (`exp3.json`), motions (`motion3.json`) | Yes: documented JSON I can write and test | Once a `.moc3` exists |
| Loading and state-testing in the app | Yes | Existing E2E test with `SHOJO_TEST_MODEL` |
| Rig quality (natural head turns, mouth vowels) | Partly: auto-rigs are stiff; a human rigger is the quality ceiling | — |

**No rig will be called finished until it has been exported, loaded in the app and passed the E2E test.**
