# Character Design — Claude-chan (working name)

An anime-girl interpretation of Claude, made by Anthropic, for the Claude Shojo desktop companion.

**Source of truth:** the commissioned design artwork in `art/source/`:

| File | Role |
|---|---|
| `art/source/claude-chan_bust.webp` | **Canonical front view.** Every detail of the Live2D model follows this image. |
| `art/source/claude-chan_reference-sheet.jpg` | Supporting reference *only* for things the bust doesn’t show: back/side hair silhouette, full wing shape, expression ideas, the thinking pose. Where it disagrees with the bust, the bust wins (see §6). |

This document describes the existing design for the illustrator and rigger. It does not redesign it. The SVG avatar shipped in the app is an older development placeholder and **does not represent this design**.

![Source artwork with the separation plan](../art/audit/claude-chan_bust_separation-plan.png)

---

## 1. Direction

- **Identity comes from Claude**: warm coral-orange as the signature colour, an intelligent, attentive, friendly expression, a small star pin as the “spark” motif, and a heart (choker ring, ahoge) for warmth.
- **Quality bar**: the illustration polish expected of top-tier commercial VTuber models, such as the artwork associated with Ironmouse. That means expressive eyes with layered highlights, clean confident line art, soft cel shading with gradient fills, appealing proportions, and lots of secondary-motion opportunities (hair strands, ruffles, ribbons, wings). This is a **quality reference only**. Do not borrow any existing character’s face, hairstyle, outfit, colour blocking or silhouette.
- **Personality**: cute, curious and thoughtful, with gentle humour. She is helpful first, never smug: bright when things work, sheepish when they don’t.

## 2. Design breakdown (as drawn)

**Head and face**
- Soft rounded face, small pointed chin, gentle closed-mouth smile, light permanent blush, small nose highlight.
- **Heterochromia:** her right eye (viewer’s left) is **violet**, her left eye (viewer’s right) is **orange-red/amber**. Large anime eyes with two white catchlights, a darker upper iris and fine radial detail. A dark brown upper lash line with a slight wing; thin lower lashes.
- Brows are thin and mostly hidden under the bangs.
- No ears are visible (hidden by the hair); none are needed for the model.

**Hair**
- Long, wavy, **coral-orange** hair falling well past the chest, with **violet** underlayers and ombré tips.
- Side-swept bangs with one **violet streak**. One lock crosses over her left (orange) eye.
- A **heart-shaped ahoge** on top.
- Long face-framing strands fall in front of both shoulders and over the sleeves.
- No twin tails.

**Horns**: two curved horns at temple height, cream with **violet tips** and soft ridges. Rigid; they move with the head.

**Wings**: small cream bat wings behind the shoulders, with pale membranes and soft brown line art. Both tips are cut off by the frame in the bust image; complete them using the reference sheet’s wing shape.

**Outfit (cute classic / soft gothic)**
- Cream blouse with an embroidered collar, cream buttons and a cascading **jabot** of layered ruffles.
- A brown satin **ribbon bow** at the collar with a small **gold star pin**: the Claude “spark” motif.
- A thin coral **choker** with a **heart ring**.
- A brown **bodice/vest** with a tonal swirl pattern and straps crossing at the waist.
- **Puffed short sleeves** with cream ruffles trimmed in brown.
- The bust shows no arms or hands. The model is bust-up; the thinking pose (hand to chin, reference sheet) is optional extra art.

## 3. Palette (sampled from the bust artwork)

![Palette](../art/audit/claude-chan_palette.png)

| Part | Hex | | Part | Hex |
|---|---|---|---|---|
| Hair highlight | `#F4AD7E` | | Skin | `#F9DAC9` |
| Hair base | `#E18960` | | Blush | `#F5BAA6` |
| Hair shadow | `#CE7156` | | Horn cream / tip | `#EFE0C9` / `#98709C` |
| Hair deep shadow | `#B15542` | | Wing membrane | `#E9DBD3` |
| Hair violet | `#834E72` | | Blouse cream | `#E4CAB3` |
| Iris, her right (violet) | `#895F9B` | | Vest brown | `#6C3E33` |
| Iris, her left (orange-red) | ≈ `#AE5544` | | Bow brown | `#7E483B` |
| Choker coral | `#BC756C` | | Line art (darkest) | `#501B17` |

Values are medians sampled from the image (`tools/art-pipeline/scripts/annotate_bust.py`). The orange-iris value is approximate, because a hair lock crosses that eye. The hex labels printed on the reference sheet are garbled AI text; don’t use them.

## 4. Expressions (required for the rig)

These are derived from the reference sheet’s expression row and the states the app shows. Each one must be drawable from the separated parts.

| Expression | Look (from the art) | App states |
|---|---|---|
| `neutral` | The bust as drawn: soft closed smile | idle |
| `smile` | Eyes curved into a smile, mouth open, stronger blush | listening, speaking, success |
| `thinking` | Eyes up and to the side, one brow raised, small mouth, hand to chin if the arm is drawn | thinking |
| `focused` | Slightly narrowed eyes, level brows, neutral mouth, looking down | working |
| `worried` | Raised inner brows, wide eyes, small open mouth, sweat drop (reference sheet) | waiting for approval |
| `surprised` | Wide eyes, small round open mouth, blush, sweat drop (reference sheet, third face) | poke |
| `sleepy` | Half-closed eyes, relaxed brows | idle after inactivity |
| `error` | Worried frown, sweat drop; optionally the small “404” speech tag from the reference sheet | error |

The procedural animator in the app adds blinking, gaze, breathing, head motion and lip sync on top of these; see `docs/ARCHITECTURE.md`.

## 5. Optional elements: decisions

| Element | Decision | Why |
|---|---|---|
| Horns | **Keep** | Part of the approved art; they add a playful, recognisable silhouette and give parallax depth. |
| Wings | **Keep** | Part of the art; they give the app a clear “energy” channel (flutter when waiting, flap on success). |
| Twin tails | **None** | Not in the art. The long loose hair already gives strong physics. |
| Gothic clothing | **Soft classic** | The art’s cream and brown blouse and vest is warmer than gothic, which suits Claude better. |
| Extra motifs (logo marks, more stars) | **Don’t add** | The star pin is enough. Don’t reproduce the Anthropic/Claude logo; “Claude” is an Anthropic trademark and this is an unofficial fan project. |

## 6. Known inconsistencies in the source images

| Topic | Bust (canonical) | Reference sheet | Resolution |
|---|---|---|---|
| Horns | Cream with violet tips | Iridescent white | Use the bust |
| Sleeves | Puffed short sleeves | Long sleeves + gloves | Use the bust (gloves only for a future full-body model) |
| Eye colours | Violet (her right) / orange-red (her left) | Same | ✓ |
| Brief text | “amber or orange eyes”, “warm pink palette” | — | The art wins: heterochromia stays; pink lives in blush, choker and highlights |
| Lettering | — | Garbled AI text and hex codes | Ignore |

## 7. Licensing notes
- Confirm you hold the rights to the source artwork and any AI-generation terms that apply to it before commissioning derivative work or distributing the model.
- Commission contracts for illustration/rigging should grant rights to the PSD, the Cubism project, and redistribution of the runtime files (`.moc3`, textures, `.json`) in app builds.
