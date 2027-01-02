# What the Agent SDK sends for a subagent

**Date:** 2026-12-03

## Context

Issue #63 needs a subagent's text, thinking and tool calls in the pane, nested under the `Agent` tool call that started it. The reducer in `plugins/dia-claude-code/reducer.ts` built every main-thread step from `stream_event` deltas, and dropped messages whose `parent_tool_use_id` was set. Which messages a subagent produces was not documented, so it was probed with Agent SDK 0.3.311 driving the local Claude Code install: one prompt that spawns one subagent, which says a line, runs `echo hi`, and answers.

## Reasoning / Learning

The probe received, in order:

| SDK message | `parent_tool_use_id` | Content |
| --- | --- | --- |
| `assistant` (main) | `null` | `tool_use` `Agent` `toolu_01Xf…` |
| `system` `task_started` | `null` | `tool_use_id: toolu_01Xf…` |
| `user` | `toolu_01Xf…` | `text` block: the prompt sent to the subagent |
| `assistant` | `toolu_01Xf…` | `thinking` (only with `forwardSubagentText`) |
| `assistant` | `toolu_01Xf…` | `text` "Running the requested command now." (only with `forwardSubagentText`) |
| `system` `task_progress` | `null` | `tool_use_id: toolu_01Xf…`, `last_tool_name: Bash` |
| `assistant` | `toolu_01Xf…` | `tool_use` `Bash` `toolu_019R…` |
| `user` | `toolu_01Xf…` | `tool_result` for `toolu_019R…` |
| `assistant` | `toolu_01Xf…` | `text` "The command ran and printed "hi"." |
| `system` `task_notification` | `null` | `status: completed` |
| `user` (main) | `null` | `tool_result` for `toolu_01Xf…` |

- A subagent sends no `stream_event` frames. Each content block arrives as one whole `assistant` message, so the reducer must build subagent steps from `assistant` messages, not from deltas.
- Without `forwardSubagentText: true` in the `query` options, a subagent's `text` and `thinking` blocks are not sent at all; its `tool_use` blocks are.
- A subagent `assistant` message carries its own `uuid`. Using it as the resume anchor would point `resumeSessionAt` into the sidechain, so `lastAssistantUuid` must only follow main-thread messages.
- The `task_*` system messages have a null `parent_tool_use_id`; they name the `Agent` call in `tool_use_id`.
- Subagents can nest: `sdk.d.ts` declares `spawn_depth` (line 6383) and `parent_agent_id` (line 6792). A nested subagent's messages carry the inner `Agent` call as `parent_tool_use_id`.
- A background subagent (its `Agent` result has `tool_use_result.status` `async_launched`) keeps sending its `assistant` and `user` messages after the main turn's `result`, and its `task_notification` arrives last. In a run of dia with SDK 0.3.311 on 2026-12-04, a background subagent ran for 77 s, including a 72 s foreground `Bash` call, and no `tool_progress` arrived for it, heartbeat or otherwise. A foreground subagent in the same session received `<AgentCallId>-heartbeat-0` with `elapsed_time_seconds: 30`. A background subagent's card time therefore comes from the renderer clock only.
- In a run of dia on this branch, a subagent's foreground `Bash` call ran for 42 s (`for i in 1 2 3 4 5 6; do sleep 7; done`) and no `tool_progress` named it. One `tool_progress` arrived with `tool_use_id` `toolu_01TPQiAbzkJKzb1CSbRUzM1u-heartbeat-0` and `elapsed_time_seconds: 30`: the `Agent` call's id with a `-heartbeat-0` suffix, not the id of any tool call. Whether that message's `parent_tool_use_id` was set was not recorded.

## Implication

Route on `parent_tool_use_id` before any main-thread state is touched: a parented message must not update the resume anchor, close the main thread's streaming text or reasoning, or clear the main turn's status. The reducer emits `SubagentContentReceived` and tool-call messages carrying `parentToolCallId`, and the pane nests them under the `Agent` part; see the `subagent-transcript-data` design spec (deleted, in git history). Do not expect `elapsedSeconds` on a subagent's nested tool call from the SDK version above. The reducer maps a `-heartbeat-<n>` id back to the pending `Agent` call it names (`progressTarget` in `plugins/dia-claude-code/reducer.ts`), so the `Agent` call carries `elapsedSeconds`; see `docs/designs/subagent-sidebar-status.md`.
