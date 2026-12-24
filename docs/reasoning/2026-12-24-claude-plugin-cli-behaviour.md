# `claude plugin` behaviour that its help does not state

**Date:** 2026-12-24

## Context

`plugins/dia-claude-code/claude-plugins.ts` drives `claude plugin … --json`. Each fact below was observed on Claude Code 2.1.356 with `CLAUDE_CONFIG_DIR` set to an empty directory.

## Reasoning / Learning

- The CLI treats itself as inside a Claude Code session when `CLAUDECODE` or `CLAUDE_CODE_CHILD_SESSION` is set, and then ignores `--accept-command` ("--accept-command is ignored inside a Claude Code session"). Removing `CLAUDECODE` and `CLAUDE_CODE_ENTRYPOINT` alone does not change this.
- A plugin whose marketplace source is a command is refused with `failureCode: "command_source_refused"` and `shownCommand: { kind, pluginId, command, mode, catalogRevision, sha256 }`. The result line is the last stdout line.
- Enabling an enabled plugin, or disabling a disabled one, exits 1 with `failureCode: "already_in_goal_state"`.
- `plugin list --json` prints one entry per scope, and every entry of a plugin carries the same effective `enabled` value for the working directory.

## Implication

A test run from inside a Claude Code session must unset both variables before probing approval behaviour.
