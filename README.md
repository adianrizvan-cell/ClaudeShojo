# Claude Shojo

<img width="150" alt="Claude Shojo app icon: Claude-chan with a propeller cap and a lollipop" src="docs/images/icon.png" />

**Claude-chan lives on your desktop and shows you what Claude Code is doing.** She's a Live2D demon girl who sits on top of your windows, even full-screen apps. When Claude thinks, she thinks. When it reads, edits or runs commands, a thought bubble shows it. When it needs your approval she waits for you, and when a task is done she celebrates.

Use Codex too? **Codex-chan** takes over whenever Codex is working, with her own thought-bubble emotes, and Claude-chan comes back when Claude Code does.

<p align="center">
  <img width="300" alt="Demo: Claude Code works on a task; she thinks, reads, edits, waits for approval, runs the tests and celebrates" src="docs/images/demo.webp" />
  <br>
  <sub>The real app and her Live2D model, recorded automatically (1.6× speed). <a href="docs/media/demo.mp4">Video (MP4)</a></sub>
</p>

## What she shows

| | | | | |
|:-:|:-:|:-:|:-:|:-:|
| <img width="150" alt="Idle" src="docs/images/states/idle.png"><br>**Hanging out** | <img width="150" alt="Thinking" src="docs/images/states/thinking.png"><br>**Thinking** | <img width="150" alt="Reading files" src="docs/images/states/reading.png"><br>**Reading files** | <img width="150" alt="Editing code" src="docs/images/states/editing.png"><br>**Editing code** | <img width="150" alt="Running commands" src="docs/images/states/running.png"><br>**Running commands** |
| <img width="150" alt="Waiting for your approval" src="docs/images/states/waiting.png"><br>**Needs you** | <img width="150" alt="Done" src="docs/images/states/success.png"><br>**Done!** | <img width="150" alt="Error" src="docs/images/states/error.png"><br>**Something broke** | <img width="150" alt="Dancing to music" src="docs/images/states/dancing.png"><br>**Dancing to music** | <img width="150" alt="Sleepy" src="docs/images/states/sleepy.png"><br>**Napping** |

### Outfits

| | | | |
|:-:|:-:|:-:|:-:|
| <img width="170" alt="Propeller cap and lollipop outfit" src="docs/images/states/skin-idle.png"><br>**Propeller cap & lollipop** | <img width="170" alt="While Claude works the propeller spins faster" src="docs/images/states/skin-working.png"><br>The propeller spins faster while Claude works | <img width="170" alt="She bites her lollipop when a task is done" src="docs/images/states/skin-bite.png"><br>Task done: she takes a bite | <img width="170" alt="The lollipop with a bite out of it" src="docs/images/states/skin-bitten.png"><br>About a second later it's whole again |

The cap turns and tilts with her head.

### Codex-chan

| | | |
|:-:|:-:|:-:|
| <img width="170" alt="Codex-chan thinking" src="docs/images/states/codex-thinking.png"><br>**Thinking** | <img width="170" alt="Codex-chan editing code" src="docs/images/states/codex-editing.png"><br>**Editing code** | <img width="170" alt="Codex-chan done" src="docs/images/states/codex-success.png"><br>**Done!** |

She appears when Codex is working, or always if you pick her in Settings → Her → *Who she is*. She doesn't have a Live2D rig yet, so she's drawn from her standing sticker: she sways, breathes and hops when a task is done, but her face doesn't move like Claude-chan's.

## Install (macOS)

1. Download the newest `Claude.Shojo-*-arm64-mac.zip` (Apple Silicon) or `Claude.Shojo-*-mac.zip` (Intel) from [Releases](../../releases/latest).
2. Unzip it and drag **Claude Shojo** into Applications.
3. The app isn't signed with a paid Apple Developer ID, so macOS says it's "damaged" until you run this once in Terminal (and again after each update):
   ```bash
   xattr -cr "/Applications/Claude Shojo.app"
   ```
4. Open it. She appears at the bottom-right of your screen.
5. In Settings → **Connections**, click **Connect** for Claude Code (and **Connect Codex** if you use Codex), then start a new session. Codex asks you once to review the new hooks; approve Claude Shojo's.

Everything she needs is built in, including the Live2D Cubism Core and her rigged model.

## Using her

- **Drag** her anywhere. Drop her near a corner and she snaps into it.
- **Hover** for buttons: settings, click-through, hide, quit.
- **Right-click** for a quick menu.
- Only her own pixels take clicks. Everything around her, including the space above her head, clicks through to the window behind.

| Shortcut | Action |
|---|---|
| `Ctrl+Alt+Shift+H` | Show or hide her |
| `Ctrl+Alt+Shift+L` | Click-through on/off |
| `Ctrl+Alt+Shift+S` | Open settings |

### Settings

| Her | Connections | About |
|:-:|:-:|:-:|
| <img width="260" alt="Her settings: who she is, outfit, size, stay on top, snapping, click-through, reactions" src="docs/images/panel-her.png"> | <img width="260" alt="Claude Code and Codex connections" src="docs/images/panel-connections.png"> | <img width="260" alt="About, shortcuts and your data" src="docs/images/panel-about.png"> |

- **Who she is:** *Auto* shows Claude-chan for Claude Code and Codex-chan for Codex (whoever was heard from last); or pick one to keep her.
- **Thought bubble:** emotes for thinking, reading, editing, running commands, searching, the web, waiting, done, errors, napping and music. To use your own pictures, click *Open emotes folder* and drop images into a state's folder.
- **Dance to music:** she nods on the beat and sways to whatever your computer is playing. The sound is analysed on your computer and never recorded. macOS asks once for Screen & System Audio Recording permission; only the audio is used.
- **Stay on top:** keeps her over other windows and full-screen apps, on every desktop.

## How it works with Claude Code and Codex

**Connect** adds small hooks to `~/.claude/settings.json`; **Connect Codex** adds the same kind of hooks to `~/.codex/hooks.json`. Your existing files are backed up first, and only Claude Shojo's own entries are ever changed. Codex asks you to review new or changed hooks once (at startup or in `/hooks`).

The hooks report events to the app on `127.0.0.1`: a prompt, tool use, permission requests, turn complete and errors. They run in the background, print nothing and can't block or change Claude Code or Codex. If several terminals are running, she combines them, and approvals take priority.

She only knows what the documented hooks report. She doesn't read your prompts or the replies, and nothing leaves your computer.

Details and troubleshooting are in [`docs/CLAUDE_CODE_INTEGRATION.md`](docs/CLAUDE_CODE_INTEGRATION.md).

## Troubleshooting

| Problem | Fix |
|---|---|
| macOS says the app is "damaged" | Run `xattr -cr "/Applications/Claude Shojo.app"` once after installing or updating. |
| She doesn't react to Claude Code | Settings → Connections → **Test it**, then start a *new* `claude` session (running sessions don't pick up new hooks). |
| Codex-chan never shows up | Settings → Connections → **Connect Codex**, start a new Codex session and approve Claude Shojo's hooks when Codex asks (or in `/hooks`). |
| She says she's watching Claude Code but sleeps through it | She was opened from a temporary copy macOS made (see the warning in Settings → Connections). Quit her, drag her into Applications, run the `xattr` command above, open her from Applications, then start a new Claude Code session. From 1.0.2 on she repairs her hooks by herself at every launch. |
| Can't click her | Click-through is on. Press `Ctrl+Alt+Shift+L`, or use the menu bar icon. |
| She's off-screen | Settings → Her → *Move her to the corner*. |
| "WebGL unsupported" | GPU acceleration is off (VM, remote desktop or a blocked driver). Update your GPU drivers. |

## Build from source

You need Node.js 20+ (22 recommended).

```bash
npm install
npm run dev                 # hot reload
npm test                    # unit tests
npm run typecheck
npm run test:e2e            # launches the app with Playwright and checks windows, states, hooks, settings
```

On Linux without a display or GPU, run the end-to-end tests with `SHOJO_E2E_SOFTWARE_GL=1 xvfb-run -a node scripts/e2e-smoke.mjs`.

A local build has no Cubism Core or rigged model. Put `live2dcubismcore.min.js` in `resources/cubism/` and her model in `resources/models/claude-chan/` first. The [release workflow](.github/workflows/release.yml) does both: it rigs her art with PSD2Live, downloads the official Core from Live2D, and packages the Mac app on Linux.

Code layout:

- `src/main`: Electron main process (windows, hook bridge, installer, settings)
- `src/renderer`: avatar and settings React apps
- `src/shared`: pure, unit-tested logic
- `hook/`: the hook relay

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Notes on how she was built are in [`notes/`](notes/README.md). The repo also opens as an Obsidian vault.

## Licenses

- **Code:** MIT ([LICENSE](LICENSE)).
- **Claude-chan's and Codex-chan's artwork, model, outfits, emotes and icon** (`art/`, `resources/`, `docs/images/`): © the Claude Shojo author, all rights reserved. They aren't covered by the MIT license. Please don't reuse or redistribute them outside this app without permission.
- **Live2D Cubism Core:** proprietary and not in this repository. Release builds include the official Core as Redistributable Code under the Live2D Proprietary Software License Agreement. **pixi-live2d-display** (MIT) embeds the Live2D Cubism Framework (Live2D Open Software License).
- **Other libraries:** PixiJS, React, Electron and zod (MIT). The M PLUS Rounded 1c font is under the SIL Open Font License. Her rig is built with [PSD2Live](https://github.com/tsunehimatoi/psd2live) (GPL-3.0), which runs as a separate build tool and isn't part of the app.
- "Claude" is a trademark of Anthropic and "Codex" of OpenAI. This is an unofficial fan project; the characters are original designs inspired by them.
