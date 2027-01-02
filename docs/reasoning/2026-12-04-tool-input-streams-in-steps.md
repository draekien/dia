# A tool call's input streams for tens of seconds with no other event

**Date:** 2026-12-04

## Context

Issue #146 reported a turn that showed no progress for minutes while the model wrote a long tool input. The question was what the Agent SDK sends while a tool input streams, and whether any count (tokens or bytes) is available before the input is complete.

## Reasoning / Learning

A probe ran `query()` from `@anthropic-ai/claude-agent-sdk` 0.3.311 with `includePartialMessages: true` against Claude Code 2.1.336, and logged each top-level `stream_event` with its arrival time:

| Model | Prompt | `input_json_delta` events | Input bytes | Streamed for | Largest gap between deltas |
| --- | --- | --- | --- | --- | --- |
| `claude-haiku-5-5` | #146's prompt: 400 x `Write` | 65 | 547 | 1.5 s | not measured |
| `claude-sonnet-5` | `Write` a file of the numbers 1 to 2000, one per line | 637 | 10,977 | 31.9 s (10.25 s to 42.18 s) | 3.17 s |

- Claude Code 2.1.336 streams tool input in small `input_json_delta` events (about 17 bytes each in the Sonnet run), not in one block at `content_block_stop`.
- No other top-level event arrives between `content_block_start` and `content_block_stop` of the `tool_use` block: no `tool_progress`, no `message_delta`.
- The Messages API sends `usage.output_tokens` only in `message_delta`, after the last content block ([streaming](https://platform.claude.com/docs/en/build-with-claude/streaming), "Event types"). A token count for the input is therefore not available while it streams; the length of the streamed `partial_json` is the only measure.
- Before #146's fix, `plugins/dia-claude-code/reducer.ts` emitted nothing for `input_json_delta`, so the 31.9 s Sonnet input produced no pane event for longer than `STALL_THRESHOLD` (30 s, `plugins/dia-chat/turn-activity.ts`) and the stall cue appeared while data still arrived.
- The probe did not reproduce a stall of minutes: #146's 400-`Write` prompt produced a 547-byte input in 1.5 s. The cause of the original report is unknown.

## Implication

- The reducer reports `ToolCallUpdated { inputBytes }` each time a top-level tool call's streamed input crosses a multiple of 256 UTF-8 bytes (the `tool-input-progress` design spec (deleted, in git history)). The Sonnet run would produce 42 such events, one every 0.76 s on average.
- A subagent's tool input does not stream: a subagent sends no `stream_event` (`2026-12-03-subagent-sdk-messages.md`), so its tool calls get no `inputBytes`.
- To re-measure on a newer Claude Code, log `stream_event` messages whose `parent_tool_use_id` is null with `includePartialMessages: true`, and compare the gap between `content_block_start` and `content_block_stop` of a long `Write` with 30 s.
