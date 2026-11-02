# Claude Code Integration

Claude Shojo reacts to Claude Code through its **official hooks**. Nothing else is read: no transcripts, no private state of the Claude desktop app.

## How it works

```
Claude Code ──(hook event JSON on stdin)──► node ~/.claude-shojo/claude-shojo-hook.cjs
                                                │  reads ~/.claude-shojo/bridge.json (port + per-launch token)
                                                ▼
                       POST http://127.0.0.1:47615/v1/hooks/claude-code  (x-shojo-token)
                                                ▼
                         mapClaudeCodeHook() → AvatarStateMachine → avatar
```

- The hook script never prints anything and **always exits 0**, within 1.5 s. If the app isn’t running, `bridge.json` doesn’t exist and it exits immediately.
- Hooks are installed with `async: true` so Claude Code never waits for them. Exception: `Stop` and `StopFailure` are synchronous. With Claude Code 2.1.312 in print mode (`-p`), the CLI exited before an async `Stop` hook completed, so the end-of-turn signal was lost; synchronous delivery fixed it. Because the script prints nothing and exits 0, it cannot influence Claude Code.

## Verified behaviour

The mapping was developed against **real payloads captured from Claude Code 2.1.312** (`tests/fixtures/claude-code-hooks.json`, sanitized), produced by running `claude -p` with these hooks installed and a capture listener. Observed fields include `hook_event_name`, `session_id`, `tool_name`, `tool_input`, `tool_response`, `error`, `notification_type`, `last_assistant_message`, `prompt_id`, `permission_mode` and `cwd`.

| Hook | Avatar |
|---|---|
| `SessionStart` | listening (session tracked) |
| `UserPromptSubmit` | thinking |
| `PreToolUse` | working, with tool name and a short detail (Bash description, file basename, grep pattern, URL host). `AskUserQuestion` → waiting for you |
| `PostToolUse` | back to thinking |
| `PostToolUseFailure` | thinking + brief “oops” face |
| `PermissionRequest`, `Notification(permission_prompt / elicitation_dialog)` | waiting for approval |
| `PermissionDenied` | thinking |
| `Notification(idle_prompt)` | listening (“waiting for your next message”) |
| `Stop` | success, then listening |
| `StopFailure` | error |
| `SubagentStart` / `SubagentStop` | working / thinking |
| `PreCompact` | thinking (“Compacting context…”) |
| `SessionEnd` | session removed |

Privacy: events carry tool names and short details (a file name, a command's description) to the app on `127.0.0.1` only. Prompts, file contents, tool output and assistant text are never sent or shown.

## Setup

1. Start Claude Shojo. The bridge listens on `127.0.0.1:47615`; change the port in Settings → Claude Code → Advanced if it’s taken.
2. Settings → **Claude Code → Connect**. This:
   - copies `claude-shojo-hook.cjs` to `~/.claude-shojo/`,
   - backs up `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) to `settings.json.shojo-backup-<timestamp>`,
   - merges one hook entry per event, marked by `claude-shojo-hook` in the command. Existing hooks and settings are preserved, and **Uninstall** removes only these entries.
   - It refuses to edit a settings file that isn’t valid JSON.
3. **Test it**: this executes the real hook script with synthetic events and confirms they reach the avatar.
4. Start a **new** Claude Code session, since hooks are read at startup. Approve them in `/hooks` if Claude Code asks you to review hook changes.

### Runtime for the hook command
- If `node` is on your PATH (always the case for npm installs of Claude Code), the command is `"…/node" "…/claude-shojo-hook.cjs"`.
- Otherwise the app uses its own Electron binary as Node: `ELECTRON_RUN_AS_NODE=1 "…/Claude Shojo.exe" "…/claude-shojo-hook.cjs"`. This uses POSIX-shell syntax; Claude Code runs hook commands through bash (Git Bash on Windows). If your setup runs hooks via `cmd.exe`, install Node.js or edit the command.

### Manual / project-level setup
Settings → Claude Code → *Advanced* shows the exact JSON. Paste it into a project’s `.claude/settings.json` to enable the avatar for one repository only.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Events received stays 0 | Start a *new* Claude Code session; run `/hooks` in Claude Code to confirm the hooks are listed; run the self-test. |
| “Port is already in use” | Pick another port in Settings → Claude Code → Advanced. The hook script reads the new port from `bridge.json` automatically. |
| Hook errors shown in Claude Code | Check the command in `/hooks`. If `node` isn’t found, reinstall hooks (the app will switch to the Electron runtime) or install Node.js. |
| Avatar stuck in “working” | A session ended without `SessionEnd` (e.g. a killed terminal). It clears after 30 min, or use Status → *Idle*. |

## Other integrations
Anything local can drive the avatar through `POST http://127.0.0.1:<port>/v1/events` with the `x-shojo-token` header from `~/.claude-shojo/bridge.json`, sending one or an array of events, for example `{"type":"tool.start","tool":"Build","sessionId":"ci"}`. See `src/shared/events.ts` for the full list.

## Codex

Settings → **Connections** → **Connect Codex** installs the same relay into Codex's user hooks file, `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`), with the command ending in ` codex` so the app knows who's talking. Codex's hooks share Claude Code's JSON shape and payload fields (checked against `openai/codex`: `codex-rs/protocol/src/hooks.rs`, `codex-rs/hooks/schema/generated/*.input.schema.json`), so events map the same way and arrive with source `codex`.

- Events: `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `Stop`, `SubagentStart`, `SubagentStop`, `PreCompact`.
- Codex runs user hooks only after you trust them: it asks at startup, or use `/hooks`. A changed command counts as a new hook, so the app only rewrites it when it's really out of date.
- Hooks are a stable feature in current Codex (`[features] hooks`, on by default).
- With *Who she is: Auto*, the character follows the agent that sent the latest event: Codex-chan for Codex (when her character pack is installed), Claude-chan for Claude Code.
