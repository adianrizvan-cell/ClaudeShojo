---
title: Open items and decisions
date: 2026-10-29
tags: [todo, decisions]
---

# Open items and decisions

Up: [Claude Shojo notes](README.md)

## Not yet confirmed on a real Mac

- Staying above full-screen apps.
- *Dance to music* hearing real system audio (macOS loopback capture).
- The Cubism Core download and model bundling inside the release (checked by the workflow itself).

## Needs your decision

- **Remove the macOS warning completely:** requires Apple's Developer Program ($99/year) for notarization; the workflow can be extended with your certificate as secrets.
- **Faster releases:** re-rigging takes ~9 of the ~12 minutes per build; builds could reuse the last model when `art/parts` hasn't changed.
- **Windows build** in CI.
- GitHub Actions macOS minutes count 10× on private repos; check Settings → Billing → Usage if a Mac job stalls again.

Related: [Releases and installing](2026-10-29-releases-and-install.md), [Avatar features](2026-10-29-avatar-features.md)
