# A subagent's report is the input of its `SubagentHandback` call, not the `Agent` tool output

**Date:** 2026-12-06

## Context

Issue #355: the Subagents panel showed this as a finished subagent's Result, and the transcript card showed its first line:

```
This agent's report was delivered to you as a message from "a69d2bc97ef35f486" (its SubagentHandback call). Read it there; it is not repeated here.

agentId: a69d2bc97ef35f486 (use SendMessage with to: 'a69d2bc97ef35f486', summary: '<5-10 word recap>' to continue this agent)
<usage>subagent_tokens: 82717
tool_uses: 12
duration_ms: 88692</usage>
```

`subagentOf` in `plugins/dia-chat/subagents.ts` took `result` from the `Agent` call's `output`.

## Reasoning / Learning

- In the Claude Code version in use on 2026-12-06, a subagent ends by calling a `SubagentHandback` tool. Its `tool_use` input is `{"message": "<the report>"}`, and its tool result is `{"success":true,"message":"Report delivered to your caller."}`. Source: the subagent transcripts under `~/.claude/projects/<project>/subagents/agent-*.jsonl`.
- The `Agent` tool result the parent receives is then the pointer sentence above plus the `agentId: … (use SendMessage …)` line and a `<usage>` block. The report itself is not in it.
- The schema in the Claude binary also lists `kind: "report" | "pause" | "no_report"` on `SubagentHandback`. No observed call carried a `kind`. Unverified against an SDK type: `@anthropic-ai/claude-agent-sdk` does not declare this tool.
- dia reads only `status` from the `Agent` tool's structured result (`tool_use_result`), to detect a background launch. It does not read the report from it, which carries the report in an internal field. The subagent's own `SubagentHandback` `tool_use` reaches dia as a step in `subagentSteps`, as any subagent `tool_use` does (`docs/reasoning/2026-12-03-subagent-sdk-messages.md`).

## Implication

- `result` takes the `message` of the last `SubagentHandback` step whose `kind` is absent or `report`. Without one, it takes the `Agent` output with the trailing `agentId:` block removed, and is `undefined` when what is left is the pointer sentence. A failed subagent keeps its error output.
- A `SubagentHandback` call stays a visible step and counts as a tool (user decision, issue #355).
- If a later Claude Code version renames the tool or moves the report, Result shows nothing for that subagent rather than the pointer. Check the subagent transcripts first.
