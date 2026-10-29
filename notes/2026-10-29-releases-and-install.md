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
2. **App** (Linux, since build-6): typecheck, unit tests, bundle her model (runtime files only) and the official Cubism Core, package arm64 and Intel macOS `.zip`s with electron-builder. Signing needs macOS, so they're unsigned.
3. **Publish**: a pre-release `build-N` with both zips, the model zip and the GIF.

The rig is cached (key: PSD2Live commit + hash of the art and the pipeline code), so it's only redone when the art changes.

A second workflow, [`model-branch.yml`](../.github/workflows/model-branch.yml), copies a release's model zip to the `model-files` branch, which is how a release file reaches a session that can't download from private releases.

## History

| Build | What changed |
|---|---|
| build-1 | Failed: a unit test expected `node.EXE` but macOS's case-insensitive disk returned `node.exe`. Test fixed. |
| build-2 | First release: app + model zip. |
| build-3 | Fix for the invisible model ([note](2026-10-29-invisible-model-fix.md)). |
| build-4 | Never started: the macOS job waited ~15 min for a runner and was cancelled. |
| build-5 | Claude Code chat, emotes, snapping, music, bundled Core and model, ad-hoc signing. Model rigged, but the macOS job was cancelled again after 15 min without a runner. |
| build-6 | The Mac app is now packaged on Linux (`.zip`, unsigned); the rig is cached. Built, but publishing failed (HTTP 403): the workflow token may not create a release tag on a commit that changes workflow files. |
| build-7 | Published from a commit without workflow changes: both Mac zips (Core and model inside), model zip, GIF. Head-anchored bubbles, new icon. |

## Installing

Unzip, drag into Applications, then run `xattr -cr "/Applications/Claude Shojo.app"` once per install (macOS calls unsigned downloaded apps "damaged"). Ad-hoc signing (which turns that into a one-time *Open Anyway*) needs a macOS runner; removing the warning entirely needs Apple's Developer Program ($99/year).

Related: [Rigging with PSD2Live](2026-10-29-rigging-psd2live-ci.md), [Open items](open-items.md)
