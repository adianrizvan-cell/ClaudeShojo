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

## Release gotcha

The workflow token can't publish a release whose tag points at a commit that changes `.github/workflows/` (build-6 failed this way). Run *Release* again after any later commit that doesn't touch workflows.

To publish a version: Actions → *Release* → *Run workflow* with a version (e.g. `1.0.1`), from a commit that doesn't change workflows. It creates the `v…` tag, publishes a full release and deletes the `build-*` test builds. Pushing a `v*` tag works too.

## Needs your decision

- **Remove the macOS warning completely:** requires Apple's Developer Program ($99/year) for notarization; the workflow can be extended with your certificate as secrets.
- **Windows build** in CI.
- **macOS runners:** builds 4 and 5 never got a GitHub Mac machine (likely the account's macOS minutes, which count 10× on private repos: Settings → Billing → Usage). Releases are packaged on Linux meanwhile; with a Mac runner back, the workflow could ad-hoc sign and build `.dmg`s again.

Related: [Releases and installing](2026-10-29-releases-and-install.md), [Avatar features](2026-10-29-avatar-features.md)
