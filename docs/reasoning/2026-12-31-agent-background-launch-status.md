# A background `Agent` call is identified by its result's `status`, not its input

**Date:** 2026-12-31

## Context

Issue #457: subagents read `Done` while they were still running. The reducer treated an `Agent` call as background only when its input had `run_in_background: true`.

## Reasoning / Learning

- Claude Code runs a subagent in the background when the input omits `run_in_background`. In local Claude Code 2.1.356 transcripts, 172 results of calls that omitted it had `status: "async_launched"` and 8 had `status: "completed"`.
- The `user` message carrying the tool result has the structured output in `tool_use_result`. For `Agent`, `status` is `completed`, `async_launched` or `remote_launched` (`AgentOutput` in `@anthropic-ai/claude-agent-sdk/sdk-tools.d.ts`, 0.3.311).
- `tool_use_result` appears once per message, so it is not attributed when a message holds more than one `tool_result` block.
- A subagent's own `Agent` call runs in the foreground when `run_in_background` is omitted, and in the background when it is `true`. The background launch result of such a call carries no `tool_use_result`; the `task_started` naming it has `is_backgrounded: true` (probe, Claude Code 2.1.356, SDK 0.3.311).
- The launching subagent can finish, and get its `task_notification`, while the subagent it launched in the background is still running.
- dia does not display a nested subagent's own steps, only its `Agent` call: `pane-chat.ts` nests steps one level deep.
- Unverified: that a `task_notification` naming the `Agent` call follows `remote_launched`. No such result was observed. If none arrives, the call stays running until the Claude Code process ends.

## Implication

Do not read `run_in_background` to decide whether an `Agent` call has finished. Imported transcripts (`plugins/dia-claude-code/transcript.ts`) do not have this detection and complete the call on its launch result (issue #470).
