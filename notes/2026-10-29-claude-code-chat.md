---
title: Chatting through Claude Code
date: 2026-10-29
tags: [chat, claude-code]
---

# Chatting through Claude Code

Up: [Claude Shojo notes](README.md)

## How it works

Typing into her bubble runs your own Claude Code: `claude -p --output-format stream-json --verbose --include-partial-messages`, with the prompt on stdin. No API key; your login, subscription and settings apply. Code: [`src/main/claudeCodeChat.ts`](../src/main/claudeCodeChat.ts), parser [`src/shared/claudeStream.ts`](../src/shared/claudeStream.ts).

- **Sessions:** the first message creates a session named "Claude Shojo"; later ones use `--resume <id>`. Settings → Chat → *Open in Terminal* continues it in a terminal (it's also in `claude --resume`). *New chat* starts over.
- **Working folder:** your home folder unless you choose one (its `CLAUDE.md` applies).
- **Permissions:** she can't show Claude Code's approval prompts, so by default anything that would ask is declined and she says which tool. Options: Accept edits, Auto, Plan (read-only).
- **Finding `claude` on a Mac:** apps opened from Finder get a bare PATH, so the app reads your login shell's PATH and checks the usual install folders; you can also set the path.
- Her mood follows the stream: thinking blocks, tool calls (with an emote per tool) and the reply, alongside the hook events.

The Anthropic API chat (with a key) remains as an option.

## Verification

The parser is tested against a real Claude Code 2.1.312 reply (sanitised fixture `tests/fixtures/claude-print-stream.jsonl`); the exact flags were run once against the real CLI; the end-to-end test sends a message through her bubble to a stand-in `claude` that replays that output.

Related: [Avatar features](2026-10-29-avatar-features.md), [`docs/CLAUDE_CODE_INTEGRATION.md`](../docs/CLAUDE_CODE_INTEGRATION.md)
