---
title: First public release (1.0.0)
date: 2026-10-29
tags: [release, polish]
---

# First public release (1.0.0)

Up: [Claude Shojo notes](README.md)

## What changed for 1.0.0

- **Status only.** The chat (her speech bubble, `claude -p`, the Anthropic API option) and the Japanese voice are removed. She shows what Claude Code is doing through her poses and thought-bubble emotes, and nothing else. The code is still in git history before this release if it's ever wanted back.
- **Nothing above her head takes clicks.** The chat button and speech bubble were the only clickable things there. The thought bubble ignores the mouse, and only her own pixels (checked per pixel in WebGL) and the hover buttons catch clicks. The end-to-end test checks points above her head.
- **Settings: three tabs** (Her, Claude Code, About) instead of seven. Removed: opacity, motion amount, tool details, renderer and model import, shortcut editing, chat, voice, and the state tester. The mouse-interaction choice became a single click-through switch. Colours come from the icon: cap red, yellow, blue and green, her orange hair and purple streak, and the ink line art. The window is smaller (760×680).
- **Lollipop:** bigger (0.86 head-widths), with a bite. On a success state it swings so the bitten spot reaches her mouth (`ArtMeshMouthClose`), swaps to `lollipop_bitten.png`, and swings back. About a second later the whole lollipop fades in over the bitten one. Timing: `BITE` and `bitePose` in [`src/shared/skins.ts`](../src/shared/skins.ts). The bitten image comes from `bite()` in [`make_skin.py`](../tools/art-pipeline/scripts/make_skin.py).
- **Demo** re-recorded from hook events only (no chat), plus the bite.

## Privacy for a public repo

- No chat transcripts, session IDs or test fixtures from real sessions are in the tree.
- Commit messages carried a `Claude-Session:` link to the build conversation. History was rewritten to drop those lines, and the old `build-*` prerelease tags were removed with it.
- Her artwork is marked all rights reserved in the README. It isn't MIT.

Related: [Avatar features](2026-10-29-avatar-features.md), [Releases and installing](2026-10-29-releases-and-install.md)
