---
title: The invisible model bug
date: 2026-10-29
tags: [bug, live2d, renderer]
---

# The invisible model bug

Up: [Claude Shojo notes](README.md)

**Symptom:** with a Cubism 5 Core, her model loaded and Settings showed it active, but nothing was drawn and she didn't move.

**Cause:** pixi-live2d-display bundles an older Cubism framework that reads `drawables.renderOrders` every frame. Newer Cubism 5 Cores don't provide it, so the draw loop threw on every frame.

**Fix:** [`src/shared/renderOrders.ts`](../src/shared/renderOrders.ts) supplies the order from the Core's `getRenderOrders()` if it has one, else from `drawOrders`; the renderer patches the model on load.

**Proof:** a copy of the Cubism 4 Core with `renderOrders` removed reproduced the bug exactly with the Hiyori sample (loaded, invisible, frozen). With the fix, all 26 end-to-end checks pass on both Cores. Confirmed by you on your Mac in build-3.

Related: [Releases and installing](2026-10-29-releases-and-install.md)
