# Claude Shojo

<img width="150" height="150" alt="image_2026-10-27_234322056-removebg-preview" src="https://github.com/user-attachments/assets/b28f6158-fd98-4d73-8d48-d3dda6bfdfb5" />

A desktop VTuber companion for Claude. A transparent, always-on-top anime demon girl sits on your desktop and shows what Claude is doing: **thinking, working, waiting for your approval, speaking, done, or stuck**. She is driven by Claude Code hooks and an optional Anthropic API chat, and rendered with **Live2D Cubism** (Electron + React + TypeScript).

![States](docs/images/placeholder-states.png)

> **Honest status of the art:** the character design exists as artwork (`art/source/`). It has been audited for layer separation, and the production pipeline is specified and partly tooled ([`docs/ART_PIPELINE.md`](docs/ART_PIPELINE.md)). **No layered PSD or rigged Live2D model of her exists yet.** Until it does, the app runs an older SVG **development placeholder** (shown above) that does not match the final design and is not a Live2D model. The Live2D **loading and rendering pipeline is complete and tested** with an official Cubism sample model.

## What works today vs. what needs external input

| Area | Status |
|---|---|
| Transparent, frameless, always-on-top avatar window; drag; smart click-through + lock; size, opacity, hide/show; tray; global shortcuts; launch at startup (Win/macOS) | ✅ Implemented and tested |
| Settings panel (separate window): appearance, model, Claude Code, chat, shortcuts, state tester | ✅ |
| Animation state machine (idle, listening, thinking, speaking, waiting for approval, working, success, error + sleepy) with multi-session priority | ✅ Unit-tested |
| Procedural animation: blinking, eye tracking, breathing, non-repeating idle, per-state poses, wing flaps, smooth transitions | ✅ |
| Lip sync: **audio-driven** (audio file, microphone) and **text-driven** (streamed replies, TTS word boundaries), labelled as such in the UI | ✅ |
| Live2D pipeline: Cubism Core loading, `.model3.json` import/validation, rendering, expressions, accent motions, physics, pixel hit testing, parameter mapping | ✅ Tested end to end with Live2D’s *Hiyori* sample |
| Claude Code integration via official hooks (installer, self-test, privacy toggle) | ✅ Verified against real Claude Code 2.1.312 hook payloads |
| Anthropic API chat (streaming, key stored with OS encryption in main process only) | ✅ Unit-tested with a mocked client; **needs your API key** for real use |
| **Live2D Cubism Core** (`live2dcubismcore.min.js`) | ⚠️ **You supply it** (proprietary). Download it from Live2D, then Settings → Model |
| Character design artwork + source audit + separation plan + layer manifest | ✅ `art/source/`, `art/audit/`, [`docs/CHARACTER_DESIGN.md`](docs/CHARACTER_DESIGN.md) |
| Art pipeline tooling: audit, scaffold PSD, organize See-through output, validate PSD before Cubism | ✅ `tools/art-pipeline/` (Python, tested) |
| **Layered PSD and the rigged Claude-chan model** (`.moc3`, textures, physics, expressions) | ⚠️ **Not created yet.** Needs AI decomposition (GPU) plus manual separation, drawing and Live2D rigging: [`docs/ART_PIPELINE.md`](docs/ART_PIPELINE.md), [`docs/RIGGING_WORKFLOW.md`](docs/RIGGING_WORKFLOW.md) |
| Windows installer | ⚙️ `npm run dist:win` configured. Packaging verified on Linux (`--dir`); build the Windows installer on Windows |

## Quick start

Prerequisites: **Node.js 20+** (22 recommended), npm, and Windows 10/11 (primary target; macOS and Linux also run).

```bash
npm install
npm run dev          # development with hot reload
# or
npm run build && npm start
```

The avatar appears at the bottom-right. Hover her for controls, right-click for a menu, double-click for chat. Open settings with the gear button, the tray icon, or `Ctrl+Alt+Shift+S`.

### Build a distributable

```bash
npm run dist:win     # NSIS installer + portable .exe (run on Windows)
npm run dist:mac     # .dmg (run on macOS)
npm run dist:linux   # AppImage
```

Output goes to `release/`. To bundle the Cubism Core into a build (only if your license allows it), put `live2dcubismcore.min.js` in `resources/cubism/` first.

## Using a Live2D model

1. Download the **Cubism SDK for Web** from <https://www.live2d.com/en/sdk/download/web/> and accept Live2D’s license.
2. Settings → **Model** → *Locate live2dcubismcore.min.js…* → choose `Core/live2dcubismcore.min.js` from the SDK.
3. *Import .model3.json…* → choose a model exported via Cubism Editor “Export For Runtime”. The app validates it, copies only the referenced files into its library, and activates it.
4. Adjust scale/offset, check the expression mapping (▶ previews), optionally map accent motions, and override parameter IDs if the model doesn’t use Cubism standard IDs.

Any properly licensed Cubism 3/4/5 model works, for example Live2D’s sample models for testing. For the parameter IDs the app animates, see [`docs/RIGGING_WORKFLOW.md` §3](docs/RIGGING_WORKFLOW.md#3-parameters-the-app-drives).

## Claude Code

Settings → **Claude Code** → *Install hooks* → *Run self-test* → start a new `claude` session. Details, the event mapping and troubleshooting are in [`docs/CLAUDE_CODE_INTEGRATION.md`](docs/CLAUDE_CODE_INTEGRATION.md).

The hooks are asynchronous (Stop/StopFailure are synchronous but instant) and print nothing, so they cannot block or change Claude Code. Your existing `settings.json` is backed up first. The app only sees what the documented hooks report; it has no access to the Claude desktop app’s internals.

## Talk to her (through Claude Code)

Click the little speech bubble above her head (or double-click her, or press `Ctrl+Alt+Shift+K`), type, and press Enter. The message goes to **your own Claude Code** (`claude -p`): no API key, your Claude login and settings, and the reply appears in her speech bubble. Every chat is a normal Claude Code session, so Settings → **Chat** → *Open in Terminal* continues it in `claude --resume`. Choose the folder Claude works in and its permission mode there (she can't show approval prompts, so anything that would ask is declined and she says so).

While Claude Code works (in her chat or any terminal with the hooks installed), she shows it: a thinking pose, and a **thought bubble** with an emote for thinking, reading, editing, running commands, searching, the web, waiting for your approval, done and errors. Put your own images in Settings → **Appearance** → *Open emotes folder* (one folder per state); without them she uses emoji.

Also in **Appearance**: drop her near a screen corner and she **snaps into it**; with *Always on top* she stays **over full-screen apps** and on every desktop; and *Dance to music* makes her **bob and sway to whatever your computer is playing** (system audio is analysed locally; macOS asks once for Screen & System Audio Recording permission).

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
| “Live2D Cubism Core not installed” | Import `live2dcubismcore.min.js` in Settings → Model. |
| “WebGL unsupported” | GPU acceleration is disabled (VM / remote desktop / blocked driver). Update GPU drivers. The app falls back to the placeholder in Auto mode. |
| Model loads but doesn’t move | It uses non-standard parameter IDs. Map them in Settings → Model → *Parameter ID overrides*. |
| Can’t click the avatar | Click-through lock is on: press `Ctrl+Alt+Shift+L` or use the tray. |
| Avatar lost off-screen | Tray → Reset position, or Settings → Appearance → Reset. |
| Claude Code events not arriving | See [`docs/CLAUDE_CODE_INTEGRATION.md`](docs/CLAUDE_CODE_INTEGRATION.md#troubleshooting). |
| Global shortcut does nothing | Another app owns it; choose another in Settings → General. |

## Licenses

- This project’s code: MIT.
- **Live2D Cubism Core**: proprietary, *not included*; you obtain it from Live2D under the Live2D Proprietary Software License Agreement. Distributing an app that uses Cubism may also require a **Cubism SDK Release License**, depending on your organisation’s size and revenue. Check Live2D’s current terms before publishing.
- **pixi-live2d-display** (MIT) embeds the **Live2D Cubism Framework** (Live2D Open Software License).
- PixiJS, React, Electron, `@anthropic-ai/sdk`, zod: MIT.
- Live2D models remain under their own licenses (Live2D sample models: Free Material License; not included).
- “Claude” is a trademark of Anthropic. This is an unofficial project; the character is an original design inspired by Claude.
