# Character Design Specification — “Claude-chan” (working name)

An **original** anime demon-girl VTuber that represents Claude, made by Anthropic. This document is the brief for the illustrator (layered PSD) and rigger (Live2D Cubism). The in-app SVG placeholder (`src/renderer/src/avatar/renderers/placeholder.ts`) follows this spec loosely and exists only so development can proceed. **It is not the final art.**

![Placeholder in every state](images/placeholder-states.png)
*Development placeholder in idle, listening, thinking, working, waiting for approval, success and error. This is not the Live2D model.*

---

## 1. Concept

| | |
|---|---|
| Role | A friendly desktop companion that shows what Claude is doing: thinking, working, waiting for you, done, or stuck. |
| Personality | Warm, curious, gently playful, earnest, a little bit dorky. She is helpful first, never smug. Sparkly when things work, sheepish when they don’t. |
| Archetype | A cute gothic **demon girl** whose “demonic” traits are soft and harmless: small horns, little bat wings, a single tiny fang. |
| Recognisably Claude | A warm **coral-orange** palette, an 8-ray **sunburst/spark motif** repeated in her accessories, and an attentive, thoughtful expression set. |
| Inspiration boundaries | General VTuber aesthetics (expressive anime face, demon accessories, cute gothic clothing) may be inspired by popular demon VTubers such as Ironmouse, but **do not copy** any existing character’s face, hairstyle, outfit, colour layout, logo, or model. No pink-haired twin-tail demon in a copied silhouette. This must stand on its own as an original design. |

### Resolving the brief vs. the references
The written brief mentions “pastel pink hair, long twin tails”. The two reference images show **coral-orange hair with violet ombré tips**, worn long. Both the brief’s “warm coral-orange accents” and the references point to orange, and orange also separates the design from existing pink demon VTubers, so:

- **Hair colour follows the references:** coral-orange → violet ombré, plus one violet streak in the bangs.
- **Pastel pink is kept as a secondary accent**, for example blush, wing membranes, heart details and inner ribbons.
- **Twin tails are kept from the brief** as two long, high side tails. Long loose locks frame the face, so the silhouette still reads as long hair from the front.

If the commissioner prefers loose hair as in the references, drop the tails and keep the back-hair physics groups. The rigging spec already treats them as separate groups.

---

## 2. Palette

| Token | Hex | Use |
|---|---|---|
| Coral (signature) | `#E8734A` | Sunburst motif, bow, choker heart, accents |
| Hair light / mid / dark | `#FFB07C` / `#F2804F` / `#E0683F` | Hair gradient (top → lower) |
| Hair ombré violet | `#8A55D0` | Last ~20% of hair and tail tips, bang streak `#8E5BD6` |
| Iris | `#FFD27A` → `#F59A3C` → `#D9562E`, rim `#5A2A7E` | Amber-orange eyes with a violet limbal ring |
| Pupil | `#3A1A4F` | Deep plum, not black |
| Skin / shadow | `#FFE8DA` / `#F6C7B4` | |
| Blush / pastel pink | `#FF8FA3` | Cheeks, wing membrane tint `#F3D6E8` |
| Horns | `#FBF4EA` base → `#9B6AD8` tips | Cream horns with violet tips and subtle ridges |
| Blouse / ruffles | `#FFF6EA` / `#ECD9C4` | |
| Corset / laces | `#7B4A33` / `#C58A62` | Brown corset vest |
| Dark purple details | `#3B2250` | Choker band, outlines, lash line, trim |
| Skirt / hem | `#EAD3B2` / `#B5694A` | |

Keep the overall image **warm and light**. Use dark purple only for line accents and small details, never large dark areas: she must stay readable on light and dark desktops.

---

## 3. Design sheet

**Body:** Petite, bust-up framing for the default model (head to mid-thigh). A full-body variant is optional. Proportions are moderately stylised: head ≈ 1/5 of visible height in bust-up.

**Head and face**
- Soft rounded face with a small pointed chin. Large expressive eyes: an amber-orange iris with a violet rim, a tall pupil, two highlights (large upper-left, small lower-right) and a **tiny 8-ray sparkle** in each iris as the sunburst motif.
- Thick, slightly winged upper lash line in dark purple, with the outer corner flicked up. Thin lower lash hint.
- Thin, expressive brows in hair-shadow orange (`#B3532F`).
- Small mouth, with **one tiny fang** on her left visible when smiling or speaking.
- Light permanent blush.
- **Pointed ears** (small, elf/demon style), mostly hidden by the side locks.

**Hair**
- Long bangs with soft separated locks and a violet streak on her right of centre.
- A heart-shaped **ahoge** curl on top.
- Long face-framing side locks reaching the collarbone.
- **Twin tails** tied high behind the horns with small coral bows, falling to the hips. Each tail is split into 3 sections for physics.
- Back hair: a mass behind the shoulders (secondary physics).
- A coral **sunburst hair clip** on her left side, above the bangs.

**Horns:** Two curved horns emerging from the hairline at temple height, sweeping up and outward. They are cream with violet tips, with 2–3 subtle ridges. Horns are rigid, not physics-driven, and move with the head (parallax layer).

**Wings:** Small bat wings at the upper back, visible on both sides of the torso. They have cream-pink membranes, pale coral “bones” and 3 scallops each. They are independent left/right with flap and fold parameters.

**Outfit (cute gothic, warm)**
- Cream blouse with a high frilled collar and a **ruffled jabot**.
- A coral bow at the collar with a small star/sunburst pin.
- Brown **corset vest** with criss-cross lacing and an embroidered sunburst emblem.
- Puffy short sleeves with ruffled cuffs, layered over fitted sleeves or bare arms.
- Dark purple **choker** with a coral heart pendant.
- Beige high-low skirt with a terracotta hem (full-body variant: laced ankle boots, reference sheet 2).
- Optional: fingerless gloves in skirt colour (reference sheet 2).

**Motifs:** The 8-ray sunburst appears on the hair clip, the corset emblem, the iris sparkles and the brooch. Hearts appear on the ahoge, the choker and the brooch. Do **not** reproduce the Anthropic or Claude logo exactly: the sunburst should be a generic 8-ray star. See §6.

---

## 4. Expression sheet (required)

Each expression should be drawable from the base parts. The rig provides these as `.exp3.json` files, and the procedural animator adds blinking, gaze and mouth on top.

| App expression | Look | Used for |
|---|---|---|
| `neutral` | Soft closed smile, relaxed brows | idle |
| `smile` | Eyes curved (“^ ^”) or soft-smile eyes, open smile, fang visible, more blush | listening, speaking, success |
| `thinking` | Eyes glancing up-right, one brow raised, small pursed mouth, hand-to-chin pose (`ParamArmThink`) | thinking |
| `focused` | Slightly narrowed eyes, brows lowered at the inner corners, small neutral mouth, looking down | working |
| `worried` | Raised inner brows, wide eyes, small open mouth, one **sweat drop** (`ParamSweat`) | waiting for approval, “oops” |
| `surprised` | Wide eyes with small pupils, round “o” mouth, raised brows | poked, surprised |
| `sleepy` | Half-lidded droopy eyes, relaxed brows, slow yawns (animator), optional “zzz” | idle after inactivity |
| `error` | Brows angled down and inward, wavy frown, small sweat drop, slight pout, optional tiny “404” speech sticker (reference sheet) | error |

---

## 5. Animation states (implemented)

The app animates these states procedurally on top of any rig. See `docs/ARCHITECTURE.md`.

| State | Pose / behaviour |
|---|---|
| idle | Gentle non-repeating sway, breathing, natural blinks with occasional double blinks, eyes follow the cursor, slow wing drift |
| idle + sleepy | Head droops, eyes half-closed, slow blinks, slower breathing, occasional yawn |
| listening | Leans in slightly, head tilt, soft smile |
| thinking | Looks up and to the side, head tilt, one brow up, hand to chin, fewer blinks |
| speaking | Mouth from lip sync (audio or text), small head bobs on syllables |
| waitingApproval | Wide eyes toward you, raised brows, faster breathing, wings flutter, sweat drop |
| working | Looks down “at her work”, focused brows, quick small nods |
| success | Eyes-smile, big smile, a little hop, energetic wing flaps |
| error | Worried frown, head tilt down, droopy wings, sweat drop |

---

## 6. Originality, trademarks and licensing
- The design must be original. Before final approval, compare the turnaround against well-known demon VTubers, Ironmouse in particular. Hair silhouette, colour blocking, outfit and accessories must clearly differ.
- “Claude” and the Anthropic logo are trademarks of Anthropic. Keep the motif a **generic** sunburst/asterisk, not a trace of the logo, and don’t present the character as an official Anthropic mascot unless Anthropic approves it.
- Commission contracts should transfer, or broadly license, the PSD and Cubism project rights for this app, including redistribution of the runtime files (`.moc3`, textures, `.json`) in builds.
