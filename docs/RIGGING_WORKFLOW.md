# Layered PSD & Live2D Rigging Specification — Claude-chan

Covers the PSD the rigger receives and the Cubism model the app expects. It matches the design in `docs/CHARACTER_DESIGN.md` (source art: `art/source/claude-chan_bust.webp`). How to *produce* the PSD from that image, including AI-assisted separation, is in `docs/ART_PIPELINE.md`.

```
Source art ─► upscale/extend ─► See-through decomposition ─► shojo_art organize ─► manual separation & reconstruction
          ─► shojo_art validate ─► Cubism Editor: auto mesh, auto deformers, keyforms, physics (auto sway + tuning), expressions
          ─► Export For Runtime ─► import in Claude Shojo ─► test
```

Nothing in this repository rigs the model. Rigging is done by a person in **Live2D Cubism Editor 5.x** (runs on macOS). Check Live2D’s current FREE/PRO limits: a model of this complexity needs **PRO**.

## 1. PSD layer structure

The authoritative list is **`tools/art-pipeline/layer_manifest.json`**: names, groups, which parts come from automatic decomposition, which must be drawn, which must be solid, and which parameters each serves. `python -m shojo_art scaffold` creates a PSD with exactly this structure, and `validate` checks against it. Front (top) to back:

```
Front Hair   ahoge_heart · hair_front_lock_eye · hair_front · hair_front_L · hair_front_R · hair_side_L · hair_side_R
Eye L        eye_highlight_L · eyelash_upper_L · eyelash_lower_L · eyelid_skin_L · iris_L · eyewhite_L          (her left = orange-red)
Eye R        eye_highlight_R · eyelash_upper_R · eyelash_lower_R · eyelid_skin_R · iris_R · eyewhite_R          (her right = violet)
Face         brow_L · brow_R · sweat_drop · mouth_upper_lip · mouth_lower_lip · teeth_upper · tongue · mouth_inside · nose · blush · face
Head Back    horn_L · horn_R · hair_back_strands_L · hair_back_strands_R · hair_back
Body         bow_star_pin · bow · choker · jabot · collar · sleeve_ruffle_L/R · sleeve_L/R · vest · blouse · neck · (arm_R_think)
Wings        wing_L · wing_R
```

**L/R** always means the character’s own left/right (L is on the viewer’s right), the same convention See-through uses. The app drives both eyes identically, so a mirrored mapping in the rig still works, but keep it consistent.

Mandatory painting rules:
- [ ] One part per layer, raster only, 8-bit RGB, no layer effects or adjustment layers, no fully opaque background.
- [ ] Hidden areas painted (`validate` checks solid parts for holes):
  - face under the bangs, eye lock and mouth;
  - full iris ellipses;
  - eye whites under the lids;
  - mouth interior bigger than the widest open mouth;
  - neck up under the chin;
  - back hair behind the head and shoulders;
  - blouse, vest and sleeves behind the side strands;
  - horn bases under the hair;
  - complete wings including the cropped tips.
- [ ] New art drawn: eyelid skin and closed lash lines, open-mouth set, optional thinking arm.
- [ ] Highlights separated from irises; blush separated from face.
- [ ] Canvas ≥ 3000 px tall (4096 recommended). Leave margin around the wings and below the torso.

## 2. Cubism Editor: modeling

1. **Import the PSD.** Groups become part folders.
2. **Auto Generation of Deformer** (Cubism 5.1+): designed for front-facing upright humanoids, which this bust is. Generate, then review the hierarchy against §4.
3. **Automatic mesh generation**, then hand-tune dense meshes on the eyes, mouth, bangs, side strands, wing membranes and ruffles.
4. **Clipping:** iris, pupil and highlights → `eyewhite`; teeth and tongue → `mouth_inside`.
5. **Glue** where parts share an edge: eyelash ↔ eyelid skin, lips ↔ mouth interior.

## 3. Parameters

### Driven by the app every frame (must exist, standard IDs)
The app’s animator writes these (`src/shared/live2dParams.ts`). Parameters a model doesn’t have are skipped. If you use different IDs, map them in Settings → Model → *Parameter ID overrides*.

| ID | Range | Purpose | Needed |
|---|---|---|---|
| `ParamAngleX` / `Y` / `Z` | −30…30 | Head turn / nod / tilt. Rig a **3×3 X×Y keyform grid** plus Z | ✅ |
| `ParamBodyAngleX` / `Y` / `Z` | −10…10 | Body | ✅ |
| `ParamBreath` | 0…1 | Chest, jabot and shoulders rise | ✅ |
| `ParamEyeLOpen` / `ParamEyeROpen` | 0…1 (≤ 1.2 wide) | Blink, sleepy, surprised | ✅ |
| `ParamEyeLSmile` / `ParamEyeRSmile` | 0…1 | Smiling eyes | ✅ |
| `ParamEyeBallX` / `ParamEyeBallY` | −1…1 | Gaze / cursor tracking (irises; highlights move less) | ✅ |
| `ParamBrowLY` / `RY` | −1…1 | Brow raise | ✅ |
| `ParamBrowLAngle` / `RAngle`, `ParamBrowLForm` / `RForm` | −1…1 | Brow shape | recommended |
| `ParamMouthOpenY` | 0…1 | Lip sync | ✅ |
| `ParamMouthForm` | −1…1 | Frown ↔ smile | ✅ |
| `ParamA` `ParamI` `ParamU` `ParamE` `ParamO` | 0…1 | Vowel shapes | recommended |
| `ParamCheek` | 0…1 | Blush intensity | recommended |
| `ParamWingL` / `ParamWingR` | −1…1 | Wing flap from the wing root | ✅ (this design) |
| `ParamSweat` | 0…1 | Sweat drop | recommended |
| `ParamArmThink` | 0…1 | Hand to chin (only if the arm is drawn) | optional |
| `ParamTailSway` | — | Not used by this design (no tails); omit | — |

### Physics outputs (rig-internal; the app doesn’t write them)
`ParamHairFront`, `ParamHairSide` (L/R), `ParamHairBack`, `ParamAhoge`, `ParamWingMembraneL/R`, `ParamBowSway`, `ParamJabot`, `ParamSleeve`.

## 4. Deformer hierarchy (target after auto-generation + edits)

```
Root
└─ Body (warp)                                 ← BodyAngleX/Y/Z, Breath
   ├─ Wing_L / Wing_R (rotation at root → membrane warp)   ← WingL/R, WingMembraneL/R (physics)
   ├─ Sleeves L/R (warp) → Ruffles (warp)       ← Sleeve (physics)
   ├─ Vest / Blouse / Jabot (warps)            ← Breath, Jabot (physics)
   ├─ Bow (rotation at knot) + star pin         ← BowSway (physics)
   └─ Neck (warp)
      └─ Head (rotation, pivot at neck)         ← AngleZ
         └─ Face (warp, 3×3 keyforms)          ← AngleX/Y
            ├─ Eye L / Eye R (warps)            ← EyeOpen, EyeSmile, EyeBall
            ├─ Brows (warps)                     ← Brow*
            ├─ Mouth (warp)                      ← MouthOpenY, MouthForm, A/I/U/E/O
            ├─ Front hair locks (warps)          ← HairFront (physics)
            ├─ Side strands L/R (warp chains)    ← HairSide (physics)
            ├─ Ahoge (rotation)                  ← Ahoge (physics)
            ├─ Horns (warp, parallax)            ← AngleX/Y
            └─ Back hair + back strands (warps)  ← HairBack (physics)
```

Parallax, front to back: bangs → eye lock → facial features → face → side strands → horns → back hair. Bangs shift most with AngleX/Y; back hair shifts least.

## 5. Physics (`physics3.json`)

Start with **Auto Generation of Sway Motion** (Cubism 5.1+) for hair and accessories, then tune each group in the Physics Settings dialog with head-shake previews. Inputs are angles the app animates, so physics follows the procedural motion automatically.

| Group | Inputs | Outputs | Feel |
|---|---|---|---|
| Front hair | AngleX, AngleZ, BodyAngleX | HairFront | Short, quick settle |
| Eye lock | AngleX, AngleZ | HairFront (own pendulum) | Light, slightly lagging |
| Side strands L/R | AngleX, AngleZ, BodyAngleX | HairSide L/R | Long, heavy, 3-segment chain |
| Back hair | AngleX, AngleZ, BodyAngleZ | HairBack | Slow |
| Ahoge | AngleX, AngleY, AngleZ | Ahoge | Springy |
| Wings | WingL/WingR, BodyAngleX | WingMembraneL/R | Membranes lag behind the bones |
| Bow, jabot, sleeves | BodyAngleX/Z, Breath | BowSway, Jabot, Sleeve | Subtle |

## 6. Expressions (`.exp3.json`)

Name them `neutral`, `smile`, `thinking`, `focused`, `worried`, `surprised`, `sleepy`, `error`. The app auto-maps these names, and you can also map them in Settings → Model. See CHARACTER_DESIGN.md §4 for the looks. Use **Multiply** for eye opening and **Add** for brows, mouth form and cheek, so blinking and lip sync still work on top.

## 7. Motions (optional)
Procedural animation covers idle, breathing, blinking, gaze and talking. Add accent motions only: `Happy` (success), `Tap` (poke), `Nod`, `Panic` (error). Map them in Settings → Model → *Accent motions*. The app intentionally does not auto-loop an `Idle` group.

## 8. Export
*File → Export For Runtime → moc3*, physics, expressions, motions, `cdi3`. Texture atlas 1–2 × 4096 px. Include `Groups`: `EyeBlink` (`ParamEyeLOpen`, `ParamEyeROpen`) and `LipSync` (`ParamMouthOpenY`).

```
ClaudeChan/
├─ ClaudeChan.model3.json   ├─ ClaudeChan.moc3        ├─ ClaudeChan.physics3.json
├─ ClaudeChan.cdi3.json     ├─ ClaudeChan.4096/texture_00.png
├─ expressions/*.exp3.json  └─ motions/*.motion3.json
```

## 9. Import and verify in the app
1. Settings → Model → *Locate live2dcubismcore.min.js…* (from the Cubism SDK for Web).
2. *Import .model3.json…*: the app validates every referenced file and copies only those.
3. Check the expression auto-mapping (▶ previews), scale/offset and accent motions.
4. Automated: `SHOJO_TEST_CORE=… SHOJO_TEST_MODEL=…/ClaudeChan.model3.json npm run test:e2e`. This checks load, parameter motion, blinking, the thinking pose and pixel hit testing.
5. Manual: `docs/MANUAL_TEST_CHECKLIST.md` § Live2D and the QA list below.

### Rig QA checklist
- [ ] Every “✅” parameter in §3 exists; the Model tab shows no warnings.
- [ ] Blinks close fully at 0 at every AngleX/Y keyform, with no gaps at the lid edges; the eye lock stays in front of the closed eye.
- [ ] Mouth shapes A/I/U/E/O are distinct at OpenY 0.5 and 1.0; no teeth outside the lips.
- [ ] ±30° head turns: no tearing at the jaw, neck, horns or hair edges.
- [ ] Side strands, ahoge, wings and bow settle after a fast shake (no jitter, no endless swing).
- [ ] Heterochromia is preserved in every eye state (violet her right, orange-red her left).
- [ ] Expressions combine correctly with blinking and lip sync.
- [ ] Clean transparent edges over light and dark desktops (no halo from the original grey background).
