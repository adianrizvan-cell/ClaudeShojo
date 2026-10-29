# From Design Image to Rigged Live2D Model — Production Pipeline (macOS-first)

Goal: turn the existing design (`art/source/claude-chan_bust.webp`) into a professionally layered PSD, then into a rigged Cubism model that the app’s existing Live2D renderer loads. **AI tools speed up separation and inpainting; they do not produce a rig-ready PSD on their own, and nothing produces the rig.** Every stage below says what is automated, what is assisted, and what is manual.

> **Status today (honest):** your separately drawn parts (`art/parts/raw`) are cut out, split into 21 rig layers and placed on your reference. The result is a 2208×2048 layered PSD, plus full-canvas PNGs and a manifest. QC passes with 5 review warnings: eyebrows and open mouth placed by proportion, small gaps when the hair layers move. See [art/parts/README.md](../art/parts/README.md) and §6. **No rigged model exists.** The `rig` stage waits for approval to build PSD2Live ([PSD2LIVE.md](PSD2LIVE.md)). The earlier automatic decomposition of the flat image is kept as a fallback provider; its audit is in [DECOMPOSITION_AUDIT.md](DECOMPOSITION_AUDIT.md).
---

## 0. Is the image suitable? (done, `art/audit/`)

Run: `python -m shojo_art audit art/source/claude-chan_bust.webp`

| Check | Result | Consequence |
|---|---|---|
| Pose | Front-facing, symmetrical, bust-up | ✅ Ideal for decomposition and for Cubism’s *Auto Generation of Deformer* (front-facing humanoids) |
| Line art and shading | Clean consistent outlines, cel shading, distinct colour regions | ✅ Good for automatic segmentation |
| Background | Soft radial grey gradient, no alpha | ⚠️ Needs matting; a colour key won’t work. Pale wing membranes are close to the background colour, so check the wing edges |
| Resolution | 1024×1024; eyes ≈ 80 px wide | ⚠️ Too small for Live2D. Upscale ×4 (≈ 4096 px) before separation |
| Compression | Lossy WebP | ⚠️ Expect noise along line art after upscaling; clean it up |
| Framing | Body cut at the chest (85% of the bottom edge); both wing tips cut off | ⚠️ Extend the canvas and complete the wings and lower torso |
| Occlusions | One hair lock over her left eye; long strands over the shoulders and sleeves; bangs over the brows and forehead; hair over the horn bases | ⚠️ Hidden areas must be reconstructed |
| Missing states | Mouth only closed; eyes only open; no arms | ❌ Open mouth, interior, teeth, tongue, closed eyelids (and the optional thinking arm) must be **drawn** |

**Verdict: suitable**, with the preparation and reconstruction work above. See the numbered map in `art/audit/claude-chan_bust_separation-plan.png`.

## 1. Pipeline overview

| # | Stage | Tool (macOS) | Automation |
|---|---|---|---|
| 1 | Upscale ×4 | Upscayl (`brew install --cask upscayl`), model *RealESRGAN_x4plus_anime_6B* | **Automated**, plus a quick visual check |
| 2 | Extend canvas (wing tips, lower torso) | Photoshop Generative Expand / Clip Studio + manual paint | **Assisted**: AI proposes, artist corrects line weight and style |
| 3 | Automatic layer decomposition | **See-through** (SIGGRAPH 2026, Apache-2.0 code) | **Automated**, about 20 semantic layers with inpainted hidden areas |
| 4 | Organize into the target structure | `python -m shojo_art organize` (this repo) | **Automated**: renaming, groups, L/R splits, hi-res refinement, TODO list |
| 5 | Fine separation and reconstruction | Clip Studio Paint / Photoshop / Procreate (+ Generative Fill) | **Manual, AI-assisted**: the largest human step |
| 6 | Draw missing parts | Same | **Manual**: open mouth set, eyelids, optional arm |
| 7 | Pre-flight check | `python -m shojo_art validate` | **Automated** |
| 8 | Rigging | Live2D Cubism Editor 5.x (macOS) | **Assisted**: auto deformers and auto sway; the rest is manual |
| 9 | Export, import, test | Cubism *Export For Runtime* → bundled in the app | **Mostly automated**: E2E test script plus the manual checklist |

## 2. Stage details

### 1. Upscale
- Upscayl on Mac runs Real-ESRGAN locally through Vulkan (Metal via MoltenVK). Use **RealESRGAN_x4plus_anime_6B**, ×4 → 4096×4096. Pixelmator Pro’s ML Super Resolution is an alternative.
- Check the eyes, lash lines and star pin at 100%. Upscalers can invent texture in hair; prefer the cleanest result over the sharpest.
- Save as `art/work/claude-chan_bust_4k.png` (`art/work/` is git-ignored).

### 2. Extend the canvas
- Enlarge the canvas by about 20% at the bottom and 10% on each side. Generate the missing wing tips and lower vest/blouse with Photoshop **Generative Expand**, or paint them in Clip Studio.
- **Manual pass required:** match line weight, shading style and the wing scallop shape from the reference sheet. Generated fills often drift in style.

### 3. Automatic decomposition with See-through
Repository: <https://github.com/shitagaki-lab/see-through> (code Apache-2.0; check the model-weights terms on Hugging Face before commercial use; the README doesn’t state them). It outputs a layered PSD with tags such as `front hair`, `back hair`, `headwear`, `face`, `irides-l/-r`, `eyewhite-l/-r`, `eyelash-l/-r`, `eyebrow-l/-r`, `nose`, `mouth`, `neck`, `neckwear`, `topwear`, `wings`. Hidden areas are inpainted and draw order comes from estimated depth. The authors say it is **not** a full image-to-Live2D pipeline: there is no rigging, and layer choices are semantic rather than what a Live2D artist would pick.

Where to run it (pick one):

| Option | Reliability | Notes |
|---|---|---|
| **A. Rented NVIDIA GPU** (any cloud GPU with ≥ 12 GB VRAM, e.g. a 24 GB card), run from your Mac over SSH | ✅ Supported configuration (CUDA) | Recommended. A one-off session is enough. bf16 at 1280 px needs about 12–16 GB; 8 GB works with the NF4 quantized script |
| **B. Local on Apple Silicon (PyTorch MPS)** | ⚠️ Unverified | The README documents CUDA and ROCm only. Try it on an M-series Mac with ≥ 32 GB unified memory; expect to patch device strings (`cuda` → `mps`) and possibly fall back to fp32. Treat it as an experiment |
| **C. Hosted ComfyUI workflow** (third-party services offer a See-through workflow) | ⚠️ Third-party | Convenient, but you upload your artwork to someone else’s server. Check their terms and privacy policy |
| Web “image to Live2D layers” services | ⚠️ Unverified vendor claims | Not evaluated. Privacy and quality unknown |

Run on the **extended 1024–1280 px version** (See-through’s working resolution), not the 4K file:

```bash
python inference/scripts/inference_psd.py --srcp claude-chan_bust_extended.png --save_to_psd
# 8 GB GPU: python inference/scripts/inference_psd_quantized.py --srcp … --save_to_psd
```

### 4. Organize (this repo)

```bash
cd tools/art-pipeline && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt
python -m shojo_art organize workspace/claude-chan_bust_extended.psd \
  --source art/work/claude-chan_bust_extended.png \
  --hires  art/work/claude-chan_bust_extended_4k.png \
  --out    art/work/claude-chan_organized.psd
```

What it does automatically:
- Maps See-through tags to the manifest names in `tools/art-pipeline/layer_manifest.json` (e.g. `irides-l` → `Eye L/iris_L`).
- Groups the layers.
- Splits unsplit horns and wings into L/R by connected component.
- **Hi-res refinement:** every pixel that is visible in the original is re-taken from the 4K upscale. See-through’s lower-resolution inpainted pixels are kept only where a part was hidden.
- Adds every layer that still needs human work as a hidden `TODO …` layer in the right group.
- Keeps anything unrecognised in `_Unsorted`.

Without See-through, start from `python -m shojo_art scaffold <image> --out scaffold.psd`: the same structure with every layer as a TODO and your art as a reference layer.

### 5–6. Fine separation, reconstruction and new art (human)
This is where a Live2D-ready PSD is actually made. Work through the `TODO` layers and the numbered plan:

| Work item | Why automation isn’t enough | AI assistance that helps |
|---|---|---|
| Split bangs into 3–4 locks, separate the eye lock, ahoge and side strands | Decomposition gives one “front hair” layer; physics needs individual locks | Lasso + Generative Fill to rebuild hair behind a lifted lock |
| Complete the eyes: full iris ellipses, eye whites under the lids, lash split, highlights on their own layer | Partly hidden; the lock covers her left eye | Generative Fill for the iris under the lock, then repaint by hand to keep the radial detail |
| **Draw** eyelid skin and closed-eye lash lines | Never drawn in the source | — (hand-drawn) |
| **Draw** the open-mouth set: interior, upper teeth, tongue, lower lip; A/I/U/E/O shapes are made in Cubism from these | The source mouth is a closed line | — (hand-drawn, about 5 small layers) |
| Reconstruct the face under the bangs, the neck under the chin, the horn bases, the back hair behind the head, and the blouse/vest/sleeves behind the side strands | Hidden in the source; inpainting is plausible but often style-inconsistent | See-through’s inpainting plus Generative Fill, then manual line/shading match |
| Split the outfit: vest, blouse, jabot tiers, collar, sleeves, ruffles, bow, star pin, choker | Decomposition merges clothing into `topwear` / `neckwear` | Select by colour + manual cleanup |
| Optional: thinking-pose arm and hand | Not in the bust | Reference sheet pose; hand-drawn |

Rules (from `RIGGING_WORKFLOW.md` §1): one part per layer, no layer effects, 8-bit RGB, no fully opaque rectangles, painted areas extending under anything that moves over them.

### 7. Validate before Cubism

```bash
python -m shojo_art validate art/work/claude-chan_final.psd
```

This fails on:
- missing required parts or remaining `TODO`/reference layers;
- **enclosed holes** in parts that must be solid (face, eye whites, irises, mouth interior, neck, back hair, blouse), which signal unreconstructed hidden areas;
- a canvas smaller than 3000 px;
- an opaque background baked into a layer.

### 8–9. Rig, export, import, test
Follow `docs/RIGGING_WORKFLOW.md`. Then bundle the export in `resources/models/claude-chan/` (CI does this for releases). Run `npm run test:e2e` with `SHOJO_TEST_MODEL` pointing at the export, and `docs/MANUAL_TEST_CHECKLIST.md` § Live2D.

## 3. Automation vs. manual summary

| Fully automated (scripts/AI) | AI-assisted, human-corrected | Manual only |
|---|---|---|
| Source audit, background detection, crop detection | Upscaling (quality check) | Drawing eyelids/closed eyes |
| Coarse semantic decomposition plus inpainting (See-through) | Canvas extension (wings, torso) | Drawing the open-mouth set |
| Renaming, grouping, L/R split, hi-res pixel refinement (`organize`) | Reconstruction of hidden areas | Splitting hair into physics locks |
| Pre-flight PSD validation (`validate`) | Outfit sub-part separation | Rig: keyforms for eyes, mouth, angles X/Y/Z |
| Cubism automatic mesh generation | Cubism *Auto Generation of Deformer* (5.1+, front-facing humanoids) | Physics tuning, expressions, final QA |
| App-side loading, state animation, E2E checks | Cubism *Auto Generation of Sway Motion* (hair/accessories) | — |

## 4. Rough effort (estimates, for planning only)

| Stage | Skilled person-time |
|---|---|
| Upscale + canvas extension + cleanup | 2–4 h |
| See-through run + organize | 1–2 h (plus GPU setup) |
| Fine separation, reconstruction, new mouth/eyelid art | 15–30 h |
| Rigging (bust-up, head XY grid, eyes, mouth vowels, wings, hair physics, 8 expressions) | 25–60 h |
| QA in the app + fixes | 3–6 h |

Commercial Live2D illustration and rigging commissions are a common alternative. Hand the artist the source images, this document, the manifest and `RIGGING_WORKFLOW.md`.

## 5. Automatic runner, swappable providers, local AI options (macOS)

```bash
python -m shojo_art pipeline IMAGE [--work art/work/pipeline] [--providers see-through,classical] [--inpainter telea|iopaint-lama] [--until STAGE] [--force STAGE] [--status]
python -m shojo_art providers            # what can run on this machine, and how far each provider is tested
python -m shojo_art models list          # optional weights: licence, macOS notes, verified/missing
python -m shojo_art models fetch ID      # download + hash check; never runs anything
```

**Stages:** audit → decompose (layer source) → preview → validate → qc → export → motion → rig.
- Each stage records its status, an input fingerprint, its outputs with sha256 hashes, and any error and traceback in `<work>/state.json`. The file is written after every transition.
- A re-run skips stages whose inputs are unchanged and whose outputs are intact. After a failure (crash, full disk, a provider error) the re-run starts at the failed stage.
- Changing options or damaging an output re-runs that stage and everything after it.
- **Decompose falls back through providers in order:** an unavailable, crashing or *rejected* provider is skipped. "Rejected" means its layers don't reproduce the source: coverage below 98% or mean error above 12/255. Every attempt is recorded.
- `rig` reports **blocked** (exit code 3), not failed, while PSD2Live is unapproved.

**Providers** (`shojo_art/providers.py`). Everything after decomposition reads only the PSD, so a provider can be swapped without touching the rest:

| Kind | Provider | Status |
|---|---|---|
| Decomposer | `classical` (built in, CPU, no weights) | Tested on the real art |
| Decomposer | `psd-import`: a PSD made elsewhere, e.g. See-through run on another machine, organized into the Cubism structure | `organize` unit tests |
| Decomposer | `see-through`: your own checkout via `SHOJO_SEETHROUGH_DIR`, run with a sanitized env | Not run: weights unresolved, no GPU here |
| Inpainter | `telea` (OpenCV, built in) | Tested on the real art |
| Inpainter | `iopaint-lama`: anime LaMa through the IOPaint CLI, `--device mps` | Adapter tested with a stub CLI only |
| Expression states | `procedural` (drawn closed eyes, open mouth) | Tested on the real art |

**Model weights** (`tools/art-pipeline/models.json`, stored in `~/.cache/claude-shojo/models`, never in git):
- Every file is pinned to a hash. Unpinned files need `--trust-on-first-use`, which records the sha256 so later downloads must match it.
- Entries marked `unresolved` (See-through, Qwen-Image-Layered, LivePortrait) live on Hugging Face, which this cloud session can't reach yet. Their file lists still need filling in.

**Local AI options researched for Apple Silicon** (none run yet):

| Need | Tool | macOS / Metal | Licence | Fit |
|---|---|---|---|---|
| Decomposition | See-through | CUDA/ROCm only documented, 12–16 GB VRAM at 1280 px (8 GB with NF4); MPS undocumented | Apache-2.0 code | Best fit (anime → Live2D layers); likely needs an NVIDIA machine, or a trial on MPS |
| Decomposition | Qwen-Image-Layered (diffusers `QwenImageLayeredPipeline`) | CUDA examples only; Qwen-Image-class models need ~26–40 GB unified memory | Apache-2.0 | Generic RGBA layers, not Live2D parts; heavy |
| Mask refinement | SAM 2.1 | PyTorch MPS (the optional CUDA extension is skipped) | Apache-2.0 | Could tighten part edges (the hair-lock fringes); not wired |
| Inpainting | IOPaint + anime-manga LaMa | `--device mps` supported | Apache-2.0 (repo archived Aug 2025) | Drop-in for hidden areas (wired as `iopaint-lama`) |
| Expression states | LivePortrait | Humans mode on Apple Silicon with `PYTORCH_ENABLE_MPS_FALLBACK=1`, ~20× slower than an RTX 4090 | MIT code; InsightFace detector non-commercial only | Trained on real faces, anime unsupported upstream; the procedural states stay the default |

## 6. Separately drawn parts (the default layer source)

When `art/parts/raw/` (or `--parts DIR`) holds one drawing per part, the `parts` provider runs first (`--providers parts,see-through,classical`).

| Step | Module | What it does | Verified on your drawings |
|---|---|---|---|
| Cut out | `cutout.py` | Solid parts: background flood from the border, gaps ≤ 4 px sealed, enclosed background pockets removed. Edge alpha by colour unmixing, with a residual check. Overlays (lid shading, blush, mouth glow): colour-to-alpha, so shading stays semi-transparent. Baked-in checkerboards are recognised. | All 11 drawings; 264 checkerboard crumbs removed from the wings |
| Split | `parts.py`, `eyes.py` | L/R by the emptiest middle column; neck from clothing where the neck widens. Each open eye becomes eye white / iris / lashes: lid curves fitted to the lash bottom edge and lower lid; iris = ellipse inside the opening; the hidden iris is completed by polar interpolation and the eye white behind it by row interpolation. | Both eyes; the neutral composite reproduces the drawing (mean error < 6/255) |
| Place | `align.py`, `assemble.py` | Front-to-back, occlusion-aware matching (FFT masked SSD, coarse then fine). Visible-skin coverage for the face; silhouette fit for the back hair; same-layout and proportion rules for the rest. Every layer records its method. | Front hair and body at identity; left/right scales agree within 4% |
| Write | `assemble.write_psd` | Ordered PSD with clipping masks (irides clipped by eye whites); canvas widened for the wing tips | psd-tools round-trip |
| Check | `validate`, `qc` | Coverage against the reference 93.8%, mean error 16.8/255 (redrawn parts differ in detail). QC 16 pass / 5 warn / 0 fail. | `art/parts/preview/` |
| Preview | `motion.py` | Labelled rigid-motion video: blink and talk with your state drawings | `art/parts/preview/motion_preview.mp4` |

## 7. Sources
- IOPaint: <https://github.com/Sanster/IOPaint>; LaMa weights URLs/MD5 from `iopaint/model/lama.py`
- LivePortrait: <https://github.com/KlingTeam/LivePortrait> (LICENSE notes on InsightFace)
- SAM 2: <https://github.com/facebookresearch/sam2>
- Qwen-Image-Layered: <https://github.com/QwenLM/Qwen-Image-Layered>
- See-through repository and README: <https://github.com/shitagaki-lab/see-through>
- Live2D Cubism Editor 5.1: Auto Generation of Deformer / Auto Generation of Sway Motion: <https://docs.live2d.com/en/cubism-editor-manual/auto-generation-of-deformer/>, <https://www.live2d.com/en/cubism/update/update_5_1_00/>
- Upscayl: <https://github.com/upscayl/upscayl>
