# Claude Shojo

<img width="150" height="150" alt="Claude Shojo app icon: Claude-chan with a propeller cap and a lollipop" src="docs/images/icon.png" />

A desktop VTuber companion for Claude. **Claude-chan**, a Live2D demon girl, sits on your desktop (on top of everything, even full-screen apps) and shows what Claude Code is doing: thinking, reading, editing, running commands, waiting for your approval, done, or stuck. Click the bubble above her head to talk to Claude through your own Claude Code. Electron + React + TypeScript, rendered with **Live2D Cubism**.

<p align="center">
  <img width="300" alt="Demo: you ask her to fix a failing test; she thinks, reads, edits, runs the tests, waits for your approval, answers, and celebrates" src="docs/images/demo.webp" />
  <br>
  <sub>The real app and her Live2D model, recorded automatically (1.6× speed). <a href="docs/media/demo.mp4">Full-length video (MP4)</a></sub>
</p>

## Her states

| | | | |
|:-:|:-:|:-:|:-:|
| <img width="170" alt="Idle" src="docs/images/states/idle.png"><br>**Idle** | <img width="170" alt="Typing a message into her bubble" src="docs/images/states/chat.png"><br>**You type to her** | <img width="170" alt="Thinking" src="docs/images/states/thinking.png"><br>**Thinking** | <img width="170" alt="Reading files" src="docs/images/states/reading.png"><br>**Reading files** |
| <img width="170" alt="Editing code" src="docs/images/states/editing.png"><br>**Editing code** | <img width="170" alt="Running commands" src="docs/images/states/running.png"><br>**Running commands** | <img width="170" alt="Waiting for your approval" src="docs/images/states/waiting.png"><br>**Waiting for you** | <img width="170" alt="Answering in her speech bubble" src="docs/images/states/speaking.png"><br>**Answering** |
| <img width="170" alt="Done" src="docs/images/states/success.png"><br>**Done** | <img width="170" alt="Error" src="docs/images/states/error.png"><br>**Error** | <img width="170" alt="Dancing to music" src="docs/images/states/dancing.png"><br>**Dancing to music** | <img width="170" alt="Sleepy" src="docs/images/states/sleepy.png"><br>**Sleepy** |

### Skins

| | |
|:-:|:-:|
| <img width="200" alt="Propeller cap and lollipop skin" src="docs/images/states/skin-idle.png"><br>**Propeller cap & lollipop** | <img width="200" alt="The same skin while Claude works: the propeller spins faster" src="docs/images/states/skin-working.png"><br>**…while Claude works** (the propeller spins faster) |

Settings → **Appearance** → *Skin*. The accessories follow her head and body as she moves.

## Install (macOS)

1. Open the repo's **Releases** page and download the newest `Claude.Shojo-*-arm64-mac.zip` (Apple Silicon, M1 or later) or `Claude.Shojo-*-mac.zip` (Intel).
2. Unzip it and drag **Claude Shojo** into Applications. It isn't signed (that needs a paid Apple Developer ID), so macOS calls it "damaged" until you run this once in Terminal:
   ```bash
   xattr -cr "/Applications/Claude Shojo.app"
   ```
   Then open it normally. Do this again after each update.
3. She appears at the bottom-right. Everything she needs is included: the Live2D Cubism Core and her rigged model are built in and selected automatically.
4. Settings → **Claude Code** → *Install hooks*, so she reacts to every Claude Code session on your computer, not just her own chat.

Releases are built by GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)): run *Release* from the Actions tab, or push a `v*` tag. The Mac app is packaged on Linux (GitHub's Mac machines weren't available to this repo), and her rig is reused until the art changes, so a release takes a few minutes.

## What she does

| Feature | Status |
|---|---|
| **Her model**: Live2D Cubism 5 rig (head, eyes, brows, mouth, body, hair physics; 7 expressions; idle, blink, talk, nod, shake motions), auto-rigged by PSD2Live from the parts you drew | ✅ Built in CI on every release; runs in the app with a Cubism 5 Core (included) |
| **Talk to her**: click the bubble above her head (or double-click her, or `Ctrl+Alt+Shift+K`) and type; the message continues **your most recently used Claude Code session** (in its own project folder) through your own Claude Code (`claude -p`), and the reply streams into her speech bubble. Long replies are shown whole: the bubble grows over her and scrolls, stays open while your mouse is on it, and has Reply / Open chat / close buttons | ✅ Tested against real Claude Code 2.1.312 output |
| **Reacts to Claude Code**: poses and expressions per state (thinking pose, Shy face when waiting for approval, Sad face on errors) via Claude Code hooks | ✅ |
| **Thought bubble with emotes**: thinking, typing, reading, coding, running commands, searching, web, waiting, done, error, sleepy, music ([sheet](docs/images/emotes.png)); add your own in Settings → Appearance → *Open emotes folder* | ✅ |
| **Snaps to screen corners** when you drop her near one | ✅ |
| **Stays on top of full-screen apps** and on every desktop/Space | ✅ (macOS behaviour not yet confirmed on a real Mac) |
| **Dances to music**: nods on the beat and sways to whatever your computer plays (opt-in; audio analysed locally, never recorded) | ✅ Beat tracking tested; real system-audio capture on macOS not yet confirmed |
| Transparent always-on-top window, drag, smart click-through, size/opacity, tray, global shortcuts, launch at login | ✅ |
| Blinking, eye tracking, breathing, idle motion, lip sync (text-driven, audio file, microphone) | ✅ |
| **Japanese anime-girl voice**: she says each reply aloud in casual Japanese with a [VOICEVOX](https://voicevox.hiroshiba.jp/) voice (free, runs on your Mac), her mouth following the audio; or the Mac's own Japanese voice pitched up | ✅ Tested with a stand-in VOICEVOX engine; needs the VOICEVOX app for the anime voices |
| **Skins**: Propeller cap & lollipop (cap turns and tilts with her head; the propeller spins faster while Claude works) | ✅ Recorded with her real model |
| Anthropic API chat with your own key, instead of Claude Code | ✅ Optional |
| Windows build | ⚙️ `npm run dist:win` configured, not built in CI yet |

<img width="700" alt="Her thought-bubble emotes" src="docs/images/emotes.png" />

Notes on how all of this was built, and what is still open, are in [`notes/`](notes/README.md); design and technical docs are in [`docs/`](docs/INDEX.md). The whole repo opens as an Obsidian vault and reads fine on GitHub.

## Build from source

Prerequisites: **Node.js 20+** (22 recommended), npm, and Windows 10/11 (primary target; macOS and Linux also run).

```bash
npm install
npm run dev          # development with hot reload
# or
npm run build && npm start
```

The avatar appears at the bottom-right. Hover her for controls, right-click for a menu, click the bubble above her head (or double-click her) to talk. Open settings with the gear button, the tray icon, or `Ctrl+Alt+Shift+S`.

### Build a distributable

```bash
npm run dist:win     # NSIS installer + portable .exe (run on Windows)
npm run dist:mac     # .dmg (run on macOS)
npm run dist:linux   # AppImage
```

Output goes to `release/`. A local build has no Cubism Core or rigged model unless you put `live2dcubismcore.min.js` in `resources/cubism/` and the model in `resources/models/claude-chan/` first; the release workflow does both.

## Using another Live2D model

Claude-chan is built in. To use a different model:

1. Download the **Cubism SDK for Web** from <https://www.live2d.com/en/sdk/download/web/> and accept Live2D’s license.
2. Settings → **Model** → *Locate live2dcubismcore.min.js…* → choose `Core/live2dcubismcore.min.js` from the SDK.
3. *Import .model3.json…* → choose a model exported via Cubism Editor “Export For Runtime”. The app validates it, copies only the referenced files into its library, and activates it.
4. Adjust scale/offset, check the expression mapping (▶ previews), optionally map accent motions, and override parameter IDs if the model doesn’t use Cubism standard IDs.

Any properly licensed Cubism 3/4/5 model works, for example Live2D’s sample models for testing. For the parameter IDs the app animates, see [`docs/RIGGING_WORKFLOW.md` §3](docs/RIGGING_WORKFLOW.md#3-parameters-the-app-drives).

## Claude Code

Settings → **Claude Code** → *Install hooks* → *Run self-test* → start a new `claude` session. Details, the event mapping and troubleshooting are in [`docs/CLAUDE_CODE_INTEGRATION.md`](docs/CLAUDE_CODE_INTEGRATION.md).

The hooks are asynchronous (Stop/StopFailure are synchronous but instant) and print nothing, so they cannot block or change Claude Code. Your existing `settings.json` is backed up first. The app only sees what the documented hooks report; it has no access to the Claude desktop app’s internals.

## Talk to her (through Claude Code)

Click the little speech bubble above her head (or double-click her, or press `Ctrl+Alt+Shift+K`), type, and press Enter. The message goes to **your own Claude Code** (`claude -p`): no API key, your Claude login and settings, and the reply appears in her speech bubble. By default it continues **the Claude Code session you used most recently** (found from Claude Code's own session files, in that session's project folder), so you can keep talking to the Claude you were just working with; Settings → **Chat** → *Send messages to* switches to her own separate session, and *New chat* starts a fresh one. *Open in Terminal* opens the same session in `claude --resume`. You need to be logged in to Claude Code once: run `claude` in Terminal and type `/login`. Choose the folder Claude works in and its permission mode there (she can't show approval prompts, so anything that would ask is declined and she says so).

While Claude Code works (in her chat or any terminal with the hooks installed), she shows it: a thinking pose, and a **thought bubble** with an emote for thinking, reading, editing, running commands, searching, the web, waiting for your approval, done and errors. Put your own images in Settings → **Appearance** → *Open emotes folder* (one folder per state); without them she uses emoji.

Also in **Appearance**: drop her near a screen corner and she **snaps into it**; with *Always on top* she stays **over full-screen apps** and on every desktop; and *Dance to music* makes her **bob and sway to whatever your computer is playing** (system audio is analysed locally; macOS asks once for Screen & System Audio Recording permission).

### Her voice (Japanese)

Settings → **Chat** → *Speak replies aloud*. With *Language: Japanese*, Claude adds a short casual Japanese version of each reply; the bubble keeps your language and she says the Japanese out loud.

- **Anime voices:** install the free [VOICEVOX](https://voicevox.hiroshiba.jp/) app and keep it open; pick a voice in Settings → Chat (default: 春日部つむぎ). Each VOICEVOX character has its own terms; credit it (e.g. “VOICEVOX:春日部つむぎ”) if you publish recordings.
- **Without VOICEVOX:** choose *System voice*: the Mac's Japanese voice (Kyoko / O-ren), pitched up.
- *Say hello* tests it.

### Anthropic API instead (optional)

Settings → **Chat** → *Chat with: Anthropic API key*: paste an Anthropic API key (from console.anthropic.com), enable chat, and talk to her. Defaults: model `claude-opus-5-5`, low effort for snappy replies (changeable), streaming, and server-side refusal fallback. The key is stored only in the main process, encrypted with the OS keychain (Electron `safeStorage`), or kept for the session only if encryption isn’t available. `ANTHROPIC_API_KEY` in the environment also works. Usage is billed to your Anthropic account.

## Keyboard shortcuts (global, configurable)

| Shortcut | Action |
|---|---|
| `Ctrl+Alt+Shift+H` | Show / hide avatar |
| `Ctrl+Alt+Shift+L` | Toggle click-through lock |
| `Ctrl+Alt+Shift+S` | Open settings |
| `Ctrl+Alt+Shift+K` | Type a message to her |
| `Ctrl+1…7` (in settings) | Switch tabs; `Esc` closes settings |

## Development

```bash
npm test             # unit tests (vitest): state machine, hooks mapping (real fixtures), settings,
                     # installer, bridge + hook script E2E, model validation, animator, lip sync, chat, secrets
npm run typecheck
npm run test:e2e     # builds, launches Electron via Playwright, checks windows, states, hooks, panel
```

On Linux CI or containers without a display or GPU:

```bash
SHOJO_E2E_SOFTWARE_GL=1 xvfb-run -a node scripts/e2e-smoke.mjs
# real Live2D check (files are not in the repo):
SHOJO_TEST_CORE=/path/live2dcubismcore.min.js SHOJO_TEST_MODEL=/path/Hiyori/Hiyori.model3.json \
  SHOJO_E2E_SOFTWARE_GL=1 xvfb-run -a node scripts/e2e-smoke.mjs
```

Layout: `src/main` (Electron main: windows, bridge, hooks installer, chat, settings, models), `src/preload`, `src/renderer` (avatar + panel React apps), `src/shared` (pure logic used by both, unit-tested), `hook/` (standalone hook relay), `docs/`. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

Manual verification: [`docs/MANUAL_TEST_CHECKLIST.md`](docs/MANUAL_TEST_CHECKLIST.md).

## Troubleshooting

| Problem | Fix |
|---|---|
| Black or opaque box around the avatar (Linux) | Requires a compositing window manager. Windows/macOS are transparent by default. |
| “Live2D Cubism Core not installed” | Only in builds made without it: use a release build, or import `live2dcubismcore.min.js` in Settings → Model. |
| She’s active but invisible | Fixed in build-3 and later (newer Cubism 5 Cores lack `renderOrders`). Update the app. |
| macOS says the app is “damaged” | The app isn't signed. Run `xattr -cr "/Applications/Claude Shojo.app"` once after installing or updating. |
| “Claude Code was not found” in her bubble | Install Claude Code, or set the path to `claude` in Settings → Chat. |
| Chat says it needed permission | She can’t show Claude Code’s approval prompts. Choose a permission mode in Settings → Chat, or *Open in Terminal*. |
| “WebGL unsupported” | GPU acceleration is disabled (VM / remote desktop / blocked driver). Update GPU drivers. The app falls back to the placeholder in Auto mode. |
| Model loads but doesn’t move | It uses non-standard parameter IDs. Map them in Settings → Model → *Parameter ID overrides*. |
| Can’t click the avatar | Click-through lock is on: press `Ctrl+Alt+Shift+L` or use the tray. |
| Avatar lost off-screen | Tray → Reset position, or Settings → Appearance → Reset. |
| Claude Code events not arriving | See [`docs/CLAUDE_CODE_INTEGRATION.md`](docs/CLAUDE_CODE_INTEGRATION.md#troubleshooting). |
| Global shortcut does nothing | Another app owns it; choose another in Settings → General. |

## Licenses

- This project’s code: MIT.
- **Live2D Cubism Core**: proprietary, not in this repository. Release builds download the official Core from Live2D and include it as Redistributable Code under the Live2D Proprietary Software License Agreement. Publishing an app that uses Cubism may also require a **Cubism SDK Release License**, depending on your organisation’s size and revenue. Check Live2D’s current terms before publishing widely.
- **pixi-live2d-display** (MIT) embeds the **Live2D Cubism Framework** (Live2D Open Software License).
- PixiJS, React, Electron, `@anthropic-ai/sdk`, zod: MIT.
- Claude-chan's artwork, model and emotes: yours (`art/`); rigged with [PSD2Live](https://github.com/tsunehimatoi/psd2live) (GPL-3.0), run as a separate build tool, not part of the app.
- Other Live2D models remain under their own licenses (Live2D sample models: Free Material License; not included).
- “Claude” is a trademark of Anthropic. This is an unofficial project; the character is an original design inspired by Claude.
