---
title: Codex-chan and switching characters
date: 2026-11-02
tags: [codex, characters]
---

# Codex-chan and switching characters

Up: [Claude Shojo notes](README.md)

- **Who she is** (Settings → Her): *Auto* follows the agent heard from last (main process: `lastAgent`, `resolveCharacter` in [`src/shared/characters.ts`](../src/shared/characters.ts)); or always Claude-chan / Codex-chan. The avatar gets `character:changed` and swaps body and emotes.
- **Codex hooks**: `~/.codex/hooks.json`, same JSON shape as Claude Code's; the relay script is run with the argument `codex` and posts to `/v1/hooks/codex`, so events carry source `codex`. Codex asks you to trust new or changed hooks (startup review or `/hooks`). Verified against the openai/codex source (hooks crate, protocol `HookEventsToml`, feature `hooks` stable and on by default); not yet run against a real Codex install from here.
- **She's a paid character pack** (decided 2026-11-02). Her art, rig prep and pack build live in the private repo `ClaudeShojo-codex`, not here; this repo's history was cleaned of her files. The app installs a `.shojopack` (zip: manifest, emotes, sticker, Live2D model) after checking every entry ([`characterPacks.ts`](../src/main/characterPacks.ts)) into `<userData>/packs/codex`. Without the pack, Codex events show Claude-chan. A pack file can be shared by whoever has it; license keys would need a server.
- **Her art** (private repo): 11 emotes (no sleepy one yet: napping shows an emoji), her layered PSD from `~/Developer/astra`, and closed eyes made from her own lash drawing so PSD2Live can rig a blink; visible pixels unchanged.
- **Her body without a model**: her standing sticker, moved as a whole by the animator ([`renderers/sticker.ts`](../src/renderer/src/avatar/renderers/sticker.ts)): tilt, sway, breathing, a hop on success; pixel hit test.
- **Outfits on her**: the propeller cap and lollipop are placed from each character's own horn and neck meshes (`CHARACTER_ANCHORS` in [`skins.ts`](../src/shared/skins.ts)); her proportions match Claude-chan's (horn spacing 705 vs 708 px, mouth 1.03 vs 1.02 horn widths below), and her neck mesh's centre is 0.12 horn widths lower, so her body frame is moved up by that.
- **Her open mouth**: the first pack (1.0.0) had her open mouth and closed eyes hidden in the PSD, and PSD2Live leaves hidden layers out of the model, so her mouth vanished when it opened. Fixed in the pack's rig prep (1.0.1).
- **Lollipop room**: with an outfit holding something beside her, Claude-chan shifts 5% left and shrinks to 92% so it isn't cut off at the window edge.

Related: [Avatar features](2026-10-29-avatar-features.md), [First public release](2026-10-29-first-public-release.md)
