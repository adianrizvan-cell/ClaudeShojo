---
title: Releases and installing on a Mac
date: 2026-10-29
tags: [release, macos, ci]
---

# Releases and installing on a Mac

Up: [Claude Shojo notes](README.md)

## The workflow

[`.github/workflows/release.yml`](../.github/workflows/release.yml), started from the Actions tab or by a `v*` tag:

1. **Model** (Ubuntu): assemble the PSD from `art/parts`, rig it with PSD2Live, upload the model zip and a GIF preview.
2. **App** (macOS): typecheck, unit tests, bundle her model (runtime files only) and the official Cubism Core, build arm64 and Intel `.dmg`s, ad-hoc sign, verify the signature.
3. **Publish**: a pre-release `build-N` with both dmgs, the model zip and the GIF.

A second workflow, [`model-branch.yml`](../.github/workflows/model-branch.yml), copies a release's model zip to the `model-files` branch, which is how a release file reaches a session that can't download from private releases.

## History

| Build | What changed |
|---|---|
| build-1 | Failed: a unit test expected `node.EXE` but macOS's case-insensitive disk returned `node.exe`. Test fixed. |
| build-2 | First release: app + model zip. |
| build-3 | Fix for the invisible model ([note](2026-10-29-invisible-model-fix.md)). |
| build-4 | Never started: the macOS job waited ~15 min for a runner and was cancelled. |
| build-5 | Claude Code chat, emotes, snapping, music, bundled Core and model, ad-hoc signing. Model rigged; the macOS job was again waiting for a GitHub Mac runner when these notes were written (see [Open items](open-items.md)). |

## Installing

The app is ad-hoc signed but not notarized, because that needs Apple's Developer Program ($99/year). macOS blocks it once: **System Settings → Privacy & Security → Open Anyway**. Older unsigned builds showed "damaged"; `xattr -cr "/Applications/Claude Shojo.app"` clears that.

Related: [Rigging with PSD2Live](2026-10-29-rigging-psd2live-ci.md), [Open items](open-items.md)
