---
title: Rigging with PSD2Live in GitHub Actions
date: 2026-10-29
tags: [rig, live2d, ci, psd2live]
---

# Rigging with PSD2Live in GitHub Actions

Up: [Claude Shojo notes](README.md)

## Why CI

[PSD2Live](https://github.com/tsunehimatoi/psd2live) turns a layered PSD into a Cubism model without Cubism Editor. Its build couldn't finish in the Claude Code cloud session: Google's Maven host (`dl.google.com`) is blocked there. GitHub's runners can reach it, so the release workflow builds and runs it instead.

## Safety measures

- Pinned to one reviewed commit, `5695935`, fetched from the upstream repository only.
- Gradle wrapper checked against Gradle's published checksums; the prebuilt runtime download is off (`-Ppsd2live.prebuiltRuntime=false`).
- Runs with an emptied environment (`env -i`) in a job whose token can only read the repo. Only the separate release job can write, and it runs no third-party code.
- GPL-3.0: used as a build tool, never copied into the app.

## What the model contains

`claude-chan_layers.model3.json` + `.moc3` (format version 5, Cubism 5.0), a 4096 px texture, physics for front and back hair, 7 expressions (Smile, Sad, Angry, Surprised, Shy, Sleepy, Gloomy), 5 motions (idle, blink, nod, shake, talk), standard parameter IDs (head, body, eyes, brows, mouth, vowels), plus a `.cmo3` for Cubism Editor. Takes about 9 minutes per run.

The app maps them: Smile on success/listening, Surprised when poked, Sleepy when idle long, Sad on errors, Shy while waiting for approval; thinking is a pose (head tilt, eyes up), not an expression.

Related: [Assembling the character](2026-10-29-character-assembly.md), [Releases and installing](2026-10-29-releases-and-install.md), [`docs/PSD2LIVE.md`](../docs/PSD2LIVE.md)
