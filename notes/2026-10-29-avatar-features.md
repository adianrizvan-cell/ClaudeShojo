---
title: Avatar features
date: 2026-10-29
tags: [features, ui, emotes]
---

# Avatar features

Up: [Claude Shojo notes](README.md)

## Speech bubble

A small chat bubble sits above her head. Click it (or double-click her, or `Ctrl+Alt+Shift+K`), type, Enter. Replies stream into her speech bubble; click a reply to answer.

## Thought bubble and emotes

While Claude Code works she thinks about it. Your 12 emotes plus two crying portraits:

| Emote folder | When | Your drawing |
|---|---|---|
| thinking | Claude is thinking | hand on chin |
| working | any other tool | typing on a laptop |
| reading | Read | glasses, "Reviewing file #404" |
| editing | Edit / Write | "coding" |
| running | Bash | "running commands" |
| searching | Grep / Glob | filing cabinet |
| web | WebFetch / WebSearch | "web browsing" |
| waiting | waiting for approval | arms crossed, tapping foot |
| success | done | thumbs up |
| error | something failed | "error" + the two crying portraits |
| sleepy | idle for a long time | "Zzz…" |
| music | dancing to music | headphones |

Drawings: [`art/emotes/raw/`](../art/emotes/raw/), mapping [`art/emotes/emotes.json`](../art/emotes/emotes.json), cut-outs made by `tools/art-pipeline/scripts/make_emotes.py` into `resources/emotes/`. Extra images can go in Settings → Appearance → *Open emotes folder*; they show up without a restart.

## Corner snapping

Drop her within 140 px of a screen corner and she glides into it ([`src/shared/snap.ts`](../src/shared/snap.ts)). Toggle in Appearance.

## Over full-screen apps

With *Always on top*, macOS gets the screen-saver window level and all Spaces including full-screen ones.

## Dancing to music

Opt-in (Appearance → *Dance to music*). System audio is captured through screen-capture loopback (video dropped immediately), low-passed, and fed to a beat tracker ([`src/shared/beat.ts`](../src/shared/beat.ts)) that finds the tempo by autocorrelation; she nods on every beat and sways every two. Calmer while Claude works, still while waiting for approval. macOS asks once for Screen & System Audio Recording permission.

## App icon

Your lollipop-and-propeller-cap sticker ([`art/icon/lollipop.png`](../art/icon/lollipop.png)), cut out by `tools/art-pipeline/scripts/make_icon.py` into `resources/icon.png` (1024 px); the tray uses a crop of her face, which is all that reads at ~20 px.

Related: [Chatting through Claude Code](2026-10-29-claude-code-chat.md), [Open items](open-items.md)

## Skins

Settings → Appearance → *Skin*. **Propeller cap & lollipop**: photos cut out and outlined by `tools/art-pipeline/scripts/make_skin.py` (`resources/skins/propeller/`). Each frame the renderer reads her horn and neck meshes (`ArtMeshHeadwearL/R`, `ArtMeshNeck`) from the model, so the cap sits between the horns and turns and tilts with her head; the propeller (split from the cap) spins by flipping its width, faster while Claude works; the lollipop sways beside her. Definitions and placement maths: [`src/shared/skins.ts`](../src/shared/skins.ts). Models without those meshes show no accessories.

## Voice (Japanese anime girl)

Settings → Chat → *Speak replies aloud*. With Japanese on, Claude ends each reply with a line `[ja] …` (a short casual Japanese version); it's hidden from the bubble and chat ([`src/shared/voice.ts`](../src/shared/voice.ts)) and spoken by [VOICEVOX](https://voicevox.hiroshiba.jp/) (free local engine on `127.0.0.1:50021`, [`src/main/voicevox.ts`](../src/main/voicevox.ts)); the WAV plays through her audio lip sync. Without VOICEVOX, the system's Japanese voice (pitched up) is used. Tested against a stand-in engine; the real VOICEVOX app hasn't been tried from here.

## Bigger icon

The icon sticker is cropped above the waist and fills the whole square (`make_icon.py`).
