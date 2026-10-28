# From Design Image to Rigged Live2D Model — Production Pipeline (macOS-first)

Goal: turn the existing design (`art/source/claude-chan_bust.webp`) into a professionally layered PSD, then into a rigged Cubism model that the app’s existing Live2D renderer loads. **AI tools speed up separation and inpainting; they do not produce a rig-ready PSD on their own, and nothing produces the rig.** Every stage below says what is automated, what is assisted, and what is manual.

> **Status today (honest):** the source has been audited, the separation plan and palette are documented, and the layer manifest plus the `shojo_art` tooling (audit / scaffold / organize / validate) are written and tested. **No separated layers, PSD artwork or rigged model exist yet.** Those stages need the tools and people below.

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
| 9 | Export, import, test | Cubism *Export For Runtime* → app Settings → Model | **Mostly automated**: E2E test script plus the manual checklist |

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
Follow `docs/RIGGING_WORKFLOW.md`. Then: Settings → Model → import `.model3.json`. Run the state tester, `npm run test:e2e` with `SHOJO_TEST_MODEL` pointing at the export, and `docs/MANUAL_TEST_CHECKLIST.md` § Live2D.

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

## 5. Sources
- See-through repository and README: <https://github.com/shitagaki-lab/see-through>
- Live2D Cubism Editor 5.1: Auto Generation of Deformer / Auto Generation of Sway Motion: <https://docs.live2d.com/en/cubism-editor-manual/auto-generation-of-deformer/>, <https://www.live2d.com/en/cubism/update/update_5_1_00/>
- Upscayl: <https://github.com/upscayl/upscayl>
