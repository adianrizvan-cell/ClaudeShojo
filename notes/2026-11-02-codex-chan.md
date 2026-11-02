---
title: Codex-chan and switching characters
date: 2026-11-02
tags: [codex, characters]
---

# Codex-chan and switching characters

Up: [Claude Shojo notes](README.md)

- **Who she is** (Settings → Her): *Auto* follows the agent heard from last (main process: `lastAgent`, `resolveCharacter` in [`src/shared/characters.ts`](../src/shared/characters.ts)); or always Claude-chan / Codex-chan. The avatar gets `character:changed` and swaps body and emotes.
- **Codex hooks**: `~/.codex/hooks.json`, same JSON shape as Claude Code's; the relay script is run with the argument `codex` and posts to `/v1/hooks/codex`, so events carry source `codex`. Codex asks you to trust new or changed hooks (startup review or `/hooks`). Verified against the openai/codex source (hooks crate, protocol `HookEventsToml`, feature `hooks` stable and on by default); not yet run against a real Codex install from here.
- **Her emotes**: your 11 drawings in [`art/characters/codex/emotes/raw`](../art/characters/codex/emotes/raw), mapping in `emotes.json`, cut out by `make_emotes.py --character codex` into `resources/characters/codex/emotes/`. No sleepy drawing yet, so napping shows an emoji. The "waiting" drawing has a blue-grey background (`bgSat` option).
- **Her body**: no Live2D rig yet. Until there is one she's her standing sticker (`body.png`, from the thinking drawing) moved as a whole by the animator ([`renderers/sticker.ts`](../src/renderer/src/avatar/renderers/sticker.ts)): tilt, sway, breathing, a hop on success; pixel hit test. A real rig needs layered parts like Claude-chan's ([character assembly](2026-10-29-character-assembly.md)).
- **Lollipop room**: with an outfit holding something beside her, Claude-chan shifts 5% left and shrinks to 92% so it isn't cut off at the window edge.

Related: [Avatar features](2026-10-29-avatar-features.md), [First public release](2026-10-29-first-public-release.md)
