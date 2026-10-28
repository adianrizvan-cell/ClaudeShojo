# Architecture & Animation State System

```
┌──────────────────────────── Main process (Node/Electron) ─────────────────────────────┐
│                                                                                         │
│  Integrations (adapters)            Core                         Desktop                │
│  ┌──────────────────────┐   events  ┌───────────────────────┐    ┌──────────────────┐   │
│  │ BridgeServer         │──────────►│ AvatarStateMachine    │───►│ AvatarWindow     │   │
│  │  ← Claude Code hooks │           │  (pure, clock-injected│    │  transparent,    │   │
│  │  ← /v1/events (any)  │           │   per-session tracking│    │  frameless, top, │   │
│  ├──────────────────────┤           │   transient overlays) │    │  click-through,  │   │
│  │ ChatService          │──────────►│                       │    │  drag, cursor    │   │
│  │  Anthropic API (SDK) │           └──────────┬────────────┘    ├──────────────────┤   │
│  ├──────────────────────┤                      │ state:changed   │ Tray, menus,     │   │
│  │ Panel state tester   │──────────►           ▼                 │ global shortcuts,│   │
│  └──────────────────────┘           SettingsStore · SecretStore  │ login item       │   │
│  HookInstaller · ModelLibrary · shojo:// protocol                └──────────────────┘   │
└────────────────────────────────────────┬────────────────────────────────────────────────┘
                     typed IPC (preload, contextIsolation, sandbox)
┌──────────── Avatar window (renderer) ──┴────────┐   ┌──────── Panel window (renderer) ───────┐
│ AvatarApp: RAF loop                             │   │ React settings UI: Status, Appearance, │
│  SpeechController (audio / text lip sync)       │   │ Model, Claude Code, Chat, General,     │
│  AvatarAnimator (procedural params, expression) │   │ About                                  │
│  AvatarRenderer ─┬─ Live2DRenderer (Cubism)     │   └────────────────────────────────────────┘
│                  └─ PlaceholderRenderer (SVG)   │
└─────────────────────────────────────────────────┘
```

| Concern | Code |
|---|---|
| Avatar renderer | `src/renderer/src/avatar/renderers/` (`live2d.ts`, `placeholder.ts`, `types.ts`) |
| Application UI | `src/renderer/src/panel/` |
| AI integration | `src/main/bridgeServer.ts`, `src/shared/claudeCode.ts`, `src/main/hookInstaller.ts`, `hook/claude-shojo-hook.cjs`, `src/main/chatService.ts` |
| Animation state machine | `src/shared/stateMachine.ts`, `src/shared/events.ts` |
| Procedural animation | `src/shared/animator.ts`, `src/shared/textLipSync.ts`, `src/renderer/src/avatar/audioLipSync.ts`, `speech.ts` |
| Settings | `src/shared/settings.ts` (schema), `src/main/settingsStore.ts`, `src/main/secrets.ts` |
| Desktop window controls | `src/main/avatarWindow.ts`, `src/main/menus.ts`, `src/main/index.ts` |
| IPC contract | `src/shared/ipc.ts`, `src/preload/index.ts` |

## Events → state

Every integration emits integration-neutral `AvatarEvent`s (`src/shared/events.ts`). Only the state machine decides what the avatar shows, so the avatar works identically with Claude Code, the API chat, the panel tester, or any future adapter posting to `POST /v1/events`.

| Event | Effect |
|---|---|
| `session.start` | session → listening |
| `prompt.submitted`, `thinking.start` | session → thinking (clears a lingering success/error) |
| `tool.start` | session → working (tool + short detail) |
| `tool.end` | session → thinking; `ok:false` adds a 1.2 s “oops” flash |
| `permission.request` | session → waitingApproval |
| `permission.resolved` | session → working (or thinking if denied) |
| `waiting.user` | session → listening |
| `turn.complete` | session → listening, plus a 2.6 s **success** overlay |
| `error` | 6 s **error** overlay |
| `speech.start` / `speech.end` | global speaking flag (with the lip-sync source) |
| `poke` | 1.2 s “poked” flash (surprised) |
| `user.activity` | wakes from sleepy |
| `session.end`, `reset` | remove session / clear everything |

**Resolution priority** (highest first): `waitingApproval` › `error` › `speaking` › `working` › `thinking` › `success` › `listening` (for 45 s after activity) › `idle`. Several Claude Code sessions are tracked separately. The most urgent one wins, and ties go to the most recent. Sessions silent for 30 min are dropped. After `sleepyAfterMinutes` idle, `sleepy` is set.

```
            session.start / waiting.user          prompt.submitted
   idle ◄──────────── listening ◄───────────┐ ┌──────────────► thinking ◄─────┐
    ▲   45 s no activity   │                │ │                   │  ▲         │ tool.end
    │                      │ turn.complete  │ │        tool.start ▼  │         │
  sleepy (after N min)     └──► success ────┘ │                   working ─────┘
                                 (2.6 s)       │                     │ permission.request
          error (6 s overlay, any state) ◄─────┘                     ▼
                                                              waitingApproval ──► working
                                                              (permission.resolved)
```

## Procedural animation

`AvatarAnimator.update(dt, input)` returns values for logical parameters (`src/shared/live2dParams.ts`) plus an expression name. The same output drives the Live2D model and the placeholder.

- **Per-state target pose**: head angles, brows, eyes, mouth form, wing energy, sweat, arm pose (`poseFor`).
- **Smoothing**: a critically damped spring per parameter, so transitions between states are smooth with no overshoot.
- **Non-repetitive idle**: each axis is driven by incommensurate sines with random phases (`SmoothNoise`), seeded by a PRNG. A test checks that no 5-second window repeats.
- **Blinks**: random 2–6 s intervals, 15% double blinks, slower and rarer when sleepy/working/thinking.
- **Gaze**: follows the cursor (eye tracking) with occasional saccades. When the cursor is idle for 6 s, it wanders naturally.
- **Breathing**: a sine whose rate depends on state.
- **Wings**: flap frequency and amplitude follow the state’s energy.
- **Speaking**: mouth open/form and A/I/U/E/O from lip sync, plus small head bobs.

### Lip sync — labelled honestly

| Source | Kind | When |
|---|---|---|
| Audio file test | **Audio-driven**: RMS loudness with gate/AGC; vowels estimated from band energies | Settings → Chat → *Audio lip sync test* |
| Microphone | **Audio-driven** (VTuber mode) | Settings → Chat → *Microphone lip sync* |
| Streamed chat reply | **Text-driven**: visemes from characters at ~14 chars/s | Chat replies without TTS |
| System TTS | **Text-driven**, paced by `SpeechSynthesis` word-boundary events. The Web Speech API does not expose the audio, so this is *not* audio lip sync | Chat replies with *Speak replies aloud* |

The speech bubble shows `audio lip sync` or `text-driven mouth` while the mouth is animated.

## Live2D integration details

- The **Cubism Core** is loaded at runtime from `shojo://core/live2dcubismcore.min.js` (the user-imported file), then `pixi-live2d-display/cubism4` is imported dynamically. It throws at import time without the Core.
- Built-in eye-blink, breath, focus and the auto-looping `Idle` motion are disabled. Procedural parameters are written in `afterMotionUpdate`, so **expressions, physics and pose are applied on top**. During accent motions, head/body weights drop to 0.3 so the motion shows through.
- Only parameters that exist in the model are written; values are clamped to the model’s own min/max.
- Click-through hit testing reads the pixel under the cursor (`preserveDrawingBuffer`).
- CSP stays strict: Pixi’s `@pixi/unsafe-eval` shim avoids `eval`; `'wasm-unsafe-eval'` allows only WebAssembly compilation (Cubism Core 5).

## Security model
- Renderers: `contextIsolation`, `sandbox`, no Node integration, allowlisted IPC channels, sender-frame checks in main, strict CSP, navigation and new windows blocked.
- The API key lives only in main (`safeStorage`-encrypted, session-only, or `ANTHROPIC_API_KEY`). It is never sent to renderers.
- Bridge: 127.0.0.1 only, per-launch 256-bit token in a 0600 file, Origin/Host checks against CSRF/DNS rebinding, 256 KB body limit, no execution.
- Model import: paths validated against traversal, only referenced files copied, served via a confined custom protocol.
- Only microphone (audio) permission is ever granted.
