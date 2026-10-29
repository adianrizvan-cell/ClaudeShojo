---
title: Chatting through Claude Code
date: 2026-10-29
tags: [chat, claude-code]
---

# Chatting through Claude Code

Up: [Claude Shojo notes](README.md)

## How it works

Typing into her bubble runs your own Claude Code: `claude -p --output-format stream-json --verbose --include-partial-messages`, with the prompt on stdin. No API key; your login, subscription and settings apply. Code: [`src/main/claudeCodeChat.ts`](../src/main/claudeCodeChat.ts), parser [`src/shared/claudeStream.ts`](../src/shared/claudeStream.ts).

- **Which session:** by default your **most recently used** Claude Code session: the newest transcript in `~/.claude/projects/<project>/<session-id>.jsonl` (terminal sessions and hers alike), resumed with `--resume <id>` in the folder recorded in that transcript (`latestClaudeSession`, `chatTarget` in `claudeCodeChat.ts`). If that session is open in a terminal right now, Claude Code continues it in the background or starts a copy and says so. Settings → Chat → *Send messages to: Her own session* keeps a separate session named "Claude Shojo". *New chat* starts a fresh session; *Open in Terminal* opens whichever session is the target.
- **Long replies:** shown whole, never cut. The bubble scrolls; if it doesn't fit above her head it moves to the top of the window and grows over her; while a reply streams it follows the newest text unless you scroll up; it stays open while the mouse is on it; Reply, Open chat (whole conversation in Settings → Chat) and close buttons.
- **Login:** Claude Code must be logged in once on the Mac: `claude` in Terminal, then `/login`.
- **Working folder:** your home folder unless you choose one (its `CLAUDE.md` applies).
- **Permissions:** she can't show Claude Code's approval prompts, so by default anything that would ask is declined and she says which tool. Options: Accept edits, Auto, Plan (read-only).
- **Finding `claude` on a Mac:** apps opened from Finder get a bare PATH, so the app reads your login shell's PATH and checks the usual install folders; you can also set the path.
- Her mood follows the stream: thinking blocks, tool calls (with an emote per tool) and the reply, alongside the hook events.

The Anthropic API chat (with a key) remains as an option.

## Verification

The parser is tested against a real Claude Code 2.1.312 reply (sanitised fixture `tests/fixtures/claude-print-stream.jsonl`); the exact flags were run once against the real CLI; the end-to-end test sends a message through her bubble to a stand-in `claude` that replays that output.

Related: [Avatar features](2026-10-29-avatar-features.md), [`docs/CLAUDE_CODE_INTEGRATION.md`](../docs/CLAUDE_CODE_INTEGRATION.md)
