---
title: Claude Shojo notes
date: 2026-10-29
tags: [index, claude-shojo]
---

# Claude Shojo notes

How Claude-chan went from drawings to a rigged Live2D model in a released desktop app, and what each feature does. Open this folder as an Obsidian vault, or read it on GitHub; every link is a plain relative link.

## Timeline

- [Assembling the character from drawn parts](2026-10-29-character-assembly.md): how 11 drawings became a 21-layer PSD; read before changing any art.
- [Rigging with PSD2Live in GitHub Actions](2026-10-29-rigging-psd2live-ci.md): why the rig is built in CI, what the model contains.
- [Releases and installing on a Mac](2026-10-29-releases-and-install.md): the release workflow, signing, the macOS warning.
- [The invisible model bug](2026-10-29-invisible-model-fix.md): Cubism 5 Cores without `renderOrders`.
- [Chatting through Claude Code](2026-10-29-claude-code-chat.md): `claude -p`, sessions, permissions.
- [Avatar features](2026-10-29-avatar-features.md): speech bubble, thought-bubble emotes, corner snapping, full-screen, music, icon.

## Reference

- [Open items and decisions](open-items.md): what isn't tested yet and what needs your decision.
- [Project docs](../docs/INDEX.md): architecture, design and technical docs.
- [Art pipeline tool](../tools/art-pipeline/README.md): the Python tool that cuts, assembles and checks the art.
- Folder notes: [bundled emotes](../resources/emotes/README.md), [bundled model](../resources/models/README.md), [Cubism Core](../resources/cubism/README.md), [other models](../models/README.md).
