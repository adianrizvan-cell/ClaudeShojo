# Layered Art & Live2D Rigging Workflow

This is the production path from design to a **real, fully rigged Live2D Cubism model** that this app loads. These steps require a human illustrator and rigger working in Clip Studio Paint/Photoshop and **Live2D Cubism Editor**. They cannot be done by this codebase. A generated flat image is not a rig, and the SVG placeholder in this repo is not one either.

```
Design sheet ─► Layered PSD ─► Cubism Editor (Modeling) ─► Deformers & parameters ─► Physics ─► Expressions & motions ─► Export For Runtime ─► Import in app ─► Map & test
```

## 0. What you need

| Item | Notes |
|---|---|
| Illustrator | Paints the layered PSD at **≥ 4000 px** canvas height for a bust-up model. |
| Rigger | Cubism Editor **5.x** (PRO for physics groups > a few, multiple textures ≥ 2048, and >1 texture atlas at 4096). Check Live2D’s current FREE/PRO limits before starting. |
| Cubism Editor license | PRO is needed for most commercial-quality VTuber rigs. |
| Cubism SDK for Web | Only the **Core** (`live2dcubismcore.min.js`) is needed by this app. The user imports it in Settings → Model. |
| Optional | VTube Studio for quick motion/tracking sanity checks of the exported model. |

## 1. Layered PSD specification

General rules: one part per layer; paint **hidden areas underneath** overlapping parts (behind the bangs, inside the mouth, under the eyelids, behind the arms and hair); keep clipping masks merged; no layer effects; use English layer names matching the list below. Group = folder.

```
Claude_chan.psd
├─ Front
│  ├─ hair_front_L / hair_front_C / hair_front_R      (bangs, 3+ locks, each its own layer)
│  ├─ hair_streak_violet
│  ├─ ahoge_heart
│  ├─ hairclip_sunburst
│  ├─ hair_side_L / hair_side_R                       (face-framing locks, split upper/lower)
│  └─ hand_R_think (hand for the chin pose, own layer)
├─ Face
│  ├─ brow_L / brow_R
│  ├─ eye_L                                            (repeat for eye_R)
│  │  ├─ eyelash_upper_L        (lash line + lid)
│  │  ├─ eyelash_lower_L
│  │  ├─ eyelid_skin_L          (skin that covers the eye when closed)
│  │  ├─ eye_highlight_L_1 / _2 / sparkle_L (sunburst sparkle)
│  │  ├─ pupil_L
│  │  ├─ iris_L
│  │  └─ eye_white_L
│  ├─ eye_smile_L / eye_smile_R  (“^” closed-smile lines, optional)
│  ├─ mouth
│  │  ├─ mouth_upper_lip / mouth_lower_lip
│  │  ├─ fang
│  │  ├─ teeth_upper / teeth_lower
│  │  ├─ tongue
│  │  └─ mouth_inside           (dark interior, oversized)
│  ├─ nose
│  ├─ cheek_blush
│  ├─ sweat_drop
│  ├─ face_shadow (hair shadow on forehead)
│  └─ face (skin)
├─ Head_back
│  ├─ ear_L / ear_R (pointed)
│  ├─ horn_L / horn_R (+ horn_ridge layers)
│  ├─ hair_back_main
│  ├─ hair_back_inner (darker underside)
│  ├─ twintail_L_1 / _2 / _3 , tie_bow_L                (3 sections per tail)
│  └─ twintail_R_1 / _2 / _3 , tie_bow_R
├─ Body
│  ├─ choker / choker_heart
│  ├─ neck / neck_shadow
│  ├─ collar_frill / jabot / collar_bow / bow_pin
│  ├─ blouse_torso
│  ├─ corset / corset_laces / corset_emblem
│  ├─ sleeve_puff_L / sleeve_puff_R
│  ├─ arm_L_upper / arm_L_lower / hand_L
│  ├─ arm_R_upper / arm_R_lower / hand_R
│  ├─ skirt_front / skirt_back / skirt_hem
│  └─ body_shadow layers as needed
└─ Wings
   ├─ wing_L_bone / wing_L_membrane_1..3
   └─ wing_R_bone / wing_R_membrane_1..3
```

Checklist before handing to the rigger:
- [ ] The eye white extends under the lids, and the iris is a full circle under the lids.
- [ ] The mouth interior and teeth are painted larger than the closed mouth.
- [ ] The neck continues up behind the chin, and the face skin continues under the bangs.
- [ ] Hair behind horns and ears is complete. Tail sections overlap at the joins.
- [ ] Arms are complete under the sleeves. The right hand for the thinking pose is a separate drawing.
- [ ] No merged shading across parts that move independently.

## 2. Cubism Editor: modeling

1. **Import the PSD** (File → Open), keep the layer structure, and set the canvas to match.
2. **ArtMesh generation:** run *Automatic mesh generation*, then hand-tune meshes on the eyes, mouth, brows, bangs and tails. Use denser meshes on parts that bend: tails, bangs, mouth, eyelids and wings.
3. **Glue** eyelids to eyelashes, upper lip to the mouth interior, and tail sections at their joins.
4. **Clipping:** iris, pupil and highlights clip to `eye_white`; teeth and tongue clip to `mouth_inside`.

## 3. Parameters the app drives

The app writes these **every frame** from its procedural animator (see `src/shared/live2dParams.ts`). Use these exact IDs, or map different IDs in Settings → Model → *Parameter ID overrides*. Ranges follow Cubism conventions.

| Parameter ID | Range | Drives | Required |
|---|---|---|---|
| `ParamAngleX` / `ParamAngleY` / `ParamAngleZ` | −30…30 | Head turn / nod / tilt. Rig with a **3×3 (X×Y) keyform grid** plus Z rotation | ✅ |
| `ParamBodyAngleX` / `Y` / `Z` | −10…10 | Body turn / lean / tilt | ✅ |
| `ParamBreath` | 0…1 | Chest/shoulder rise | ✅ |
| `ParamEyeLOpen` / `ParamEyeROpen` | 0…1 (allow up to 1.2 for “wide”) | Blink, sleepy, surprised | ✅ |
| `ParamEyeLSmile` / `ParamEyeRSmile` | 0…1 | Smiling eyes | ✅ |
| `ParamEyeBallX` / `ParamEyeBallY` | −1…1 | Gaze / eye tracking | ✅ |
| `ParamBrowLY` / `ParamBrowRY` | −1…1 | Brow raise | ✅ |
| `ParamBrowLAngle` / `ParamBrowRAngle` | −1…1 | Brow angle | recommended |
| `ParamBrowLForm` / `ParamBrowRForm` | −1…1 | Angry ↔ soft brow shape | recommended |
| `ParamMouthOpenY` | 0…1 | Mouth opening (lip sync) | ✅ |
| `ParamMouthForm` | −1…1 | Frown ↔ smile | ✅ |
| `ParamA` `ParamI` `ParamU` `ParamE` `ParamO` | 0…1 | Vowel mouth shapes (blend with OpenY/Form) | recommended |
| `ParamCheek` | 0…1 | Blush intensity | recommended |
| `ParamWingL` / `ParamWingR` | −1…1 | Wing flap (rotate/deform from the wing root, membranes lag via physics) | ✅ for this character |
| `ParamTailSway` | −1…1 | Extra input for twin-tail physics | recommended |
| `ParamSweat` | 0…1 | Sweat-drop visibility | recommended |
| `ParamArmThink` | 0…1 | Right hand to chin (thinking pose) | recommended |

Also add physics **output** parameters, which the app does not write. For example: `ParamHairFront`, `ParamHairSide`, `ParamHairBack`, `ParamTwinTailL1..3`, `ParamTwinTailR1..3`, `ParamWingMembraneL/R`, `ParamAhoge`, `ParamSkirt`, `ParamBowSway`.

## 4. Deformer hierarchy (suggested)

```
Root
└─ Body (warp)                      ← BodyAngleX/Y/Z, Breath
   ├─ Wings_L (rotation) → membranes (warp)     ← WingL, WingMembraneL
   ├─ Wings_R (rotation) → membranes (warp)     ← WingR, WingMembraneR
   ├─ Arm_L / Arm_R (rotation chains)           ← ArmThink (R)
   ├─ Skirt (warp)                               ← Skirt (physics)
   └─ Neck (warp)
      └─ Head (rotation, pivot at neck)         ← AngleZ
         └─ Face (warp 3×3 keyforms)            ← AngleX/Y (perspective)
            ├─ Eyes L/R (warp)                   ← EyeOpen, EyeSmile, EyeBall
            ├─ Brows L/R (warp)                  ← BrowY/Angle/Form
            ├─ Mouth (warp)                      ← MouthOpenY, MouthForm, A/I/U/E/O
            ├─ Hair_Front (warp)                 ← HairFront (physics)
            ├─ Hair_Side L/R (warp)              ← HairSide (physics)
            ├─ Horns (warp, parallax)            ← AngleX/Y
            ├─ Ahoge (rotation)                  ← Ahoge (physics)
            ├─ Hair_Back (warp)                  ← HairBack (physics)
            └─ TwinTail L/R (rotation chain 1→2→3) ← TwinTailL/R1..3 (physics)
```

Parallax depth, front to back: bangs → face features → face → side hair → horns → ears → back hair → tails. Bangs move most with AngleX/Y; back hair moves least or opposite.

## 5. Physics (`physics3.json`)

Create these physics groups. Inputs are the head/body angles the app animates, so physics reacts to the procedural motion automatically.

| Group | Inputs (weight) | Outputs | Notes |
|---|---|---|---|
| Hair front | AngleX (60), AngleZ (60), BodyAngleX (40) | HairFront | Short pendulum, quick settle |
| Hair side | AngleX, AngleZ, BodyAngleX | HairSide L/R | |
| Hair back | AngleX, AngleZ, BodyAngleZ | HairBack | Longer, slower |
| Twin tail L/R | AngleX, AngleZ, BodyAngleX, **TailSway** | TwinTail 1→2→3 | 3-vertex chain, increasing delay |
| Ahoge | AngleX, AngleY, AngleZ | Ahoge | Springy |
| Wing membranes | **WingL/WingR**, BodyAngleX | WingMembrane L/R | Membranes lag behind the bones |
| Bow / skirt | BodyAngleX/Z, Breath | BowSway, Skirt | Subtle |

Tune in the Physics Settings dialog using the head-shake preview. Keep total physics groups within your Editor license limits.

## 6. Expressions (`.exp3.json`)

Create these expressions with parameter **Add/Multiply** blends, named so the app can auto-map them. Names containing `neutral`, `smile`, `think`, `focus`, `worr`, `surprise`, `sleep` and `error`/`sad` are matched automatically, and you can also map them by hand in Settings → Model:

`neutral`, `smile`, `thinking`, `focused`, `worried`, `surprised`, `sleepy`, `error`. See CHARACTER_DESIGN.md §4.

Don’t bake eye opening or mouth opening into expressions as absolute values. Use *Multiply* on `ParamEyeLOpen/ROpen`, for example 0.6 for sleepy, so blinking still works.

## 7. Motions (`.motion3.json`), optional

The app animates idle, breathing, blinking, gaze and talking procedurally, so motions are **accents only**. Suggested groups: `Happy` (success hop), `Tap` (poke reaction), `Nod`, `Panic` (error). Map them to states in Settings → Model → *Accent motions*. The model’s `Idle` group is intentionally **not** auto-looped, because the procedural animator is the idle animation.

## 8. Export

1. Cubism Editor → **File → Export For Runtime → Export as moc3 file** (choose the moc3 version matching your target Core; Cubism 5 SDK supports all).
2. Texture atlas: 1–2 × 4096 px (or 2048 for performance), premultiplied alpha handled by the SDK.
3. Export physics (`.physics3.json`), expressions (`.exp3.json`), motions (`.motion3.json`, *Export motion file*), pose (`.pose3.json` if the arm parts swap), and display info (`.cdi3.json`).
4. Ensure the generated `Claude_chan.model3.json` references all of them, using paths relative to the file.
5. Add `Groups`: `EyeBlink` → `ParamEyeLOpen`, `ParamEyeROpen`; `LipSync` → `ParamMouthOpenY`.

Resulting folder:

```
Claude_chan/
├─ Claude_chan.model3.json
├─ Claude_chan.moc3
├─ Claude_chan.physics3.json
├─ Claude_chan.cdi3.json
├─ Claude_chan.4096/texture_00.png
├─ expressions/*.exp3.json
└─ motions/*.motion3.json
```

## 9. Import and verify in the app

1. Settings → Model → **Locate live2dcubismcore.min.js…** (from the Cubism SDK for Web download).
2. **Import .model3.json…** The app validates every referenced file and copies only those files into its library.
3. Renderer: **Auto** or **Live2D only**. In *Mapping*, adjust scale/offset, check the expression auto-mapping (▶ previews each one), and assign accent motions.
4. Use Status → **State tester** to cycle every state, then run through `docs/MANUAL_TEST_CHECKLIST.md` § Live2D.

### Rig QA checklist
- [ ] All parameters in §3 exist with the listed ranges. The model tab shows no warnings.
- [ ] Blinks fully close at 0 with no gaps at the lid edges, at every AngleX/Y keyform.
- [ ] The mouth shapes A/I/U/E/O look distinct at OpenY 0.5 and 1.0.
- [ ] Head turns ±30 show no tearing at the face edge, neck or hair.
- [ ] Twin tails, wings and hair settle naturally after a fast head shake (no jitter, no infinite swing).
- [ ] The thinking pose (`ParamArmThink`) doesn’t clip through the face at AngleX ±30.
- [ ] Expressions combine correctly with blinking and lip sync.
- [ ] Transparent edges are clean (no dark fringes) over light and dark desktops.
