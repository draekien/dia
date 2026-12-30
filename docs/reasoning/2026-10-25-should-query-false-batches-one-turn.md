# `shouldQuery: false` sends several user messages as one turn

**Date:** 2026-10-25

## Context

The message queue (`docs/designs/message-queue-and-steer.md`) sends every queued message as one turn when the running turn ends, with each message kept as its own user message. The Agent SDK has no batch API. The question was how to offer n messages on the streaming input so the agent answers once, from all n.

## Reasoning / Learning

Observed with Agent SDK 0.3.207 and a repro script (`F:/Dev/dia-verify/combined-turn-repro.mjs`, outside the repo) that offers three messages: "Remember the word apple.", "Remember the word river.", and "Now reply with every word you were asked to remember, comma separated, nothing else."

Offered as plain `SDKUserMessage`s, the CLI's own queue decides the turns:

```text
4673 user   "Remember the word apple."                       isReplay
5044 result num_turns 1
6488 user   "Remember the word river.\nNow reply with ..."   isReplay
6875 result num_turns 1
```

The first message ran as its own turn. The other two were coalesced into one user message, joined with `\n`. The transcript no longer has one user record per message, so a coalesced message has no checkpoint uuid of its own.

Offered with `shouldQuery: false` on the first n − 1 messages (`sdk.d.ts` line 4455: "When false, the message is appended to the transcript without triggering an assistant turn"):

```text
2971 user      "Remember the word apple."   isReplay
2972 result    num_turns 0
2976 user      "Remember the word river."   isReplay
2976 result    num_turns 0
4205 user      "Now reply with ..."         isReplay
4310 assistant "apple, river"
4660 result    num_turns 1
```

Each message is replayed as its own user record with its own uuid, and one assistant turn answers from all three. Each `shouldQuery: false` message also produces a `result` with `num_turns: 0`, about 1 ms after the message is offered. The session reducer maps every `result` to `TurnCompleted`, so without a guard each silent result ends the visible turn early.

Claude does not send one empty result for every held message. Observed on 2026-12-31 with Agent SDK 0.3.311 and Claude Code 2.1.356: a batch of 3 `shouldQuery: false` messages and 1 that starts a turn produced 2 results with `num_turns: 0`, not 3, both for text and for image messages. A batch of 2 held messages produced 2. Dropping one result per held message then dropped the real turn's result, and the pane stayed running until a later turn ended.

A `result` with `num_turns: 0` does not identify a `shouldQuery: false` message. Observed with the same SDK version (`F:/Dev/dia-verify/slash-result-repro.mjs`): slash commands the CLI answers without a model call produce the same result, and the visible turn must end on it.

```text
send "/cost"           → result success num_turns 0
send "/context"        → result success num_turns 0
send "/doesnotexist"   → result success num_turns 0   "Unknown command: /doesnotexist"
send "Reply with ok."  → result success num_turns 1
```

The SDK reference documents `num_turns: 0` only for batched background-task completions (https://code.claude.com/docs/en/agent-sdk/typescript.md, `SDKResultMessage` `origin`), and documents `shouldQuery: false` as "held and merged into the next user message that does trigger a turn", without its own result. The `local_command` result field that marks a command completed outside the agent loop requires Agent SDK v0.3.268; 0.3.207 does not have it.

With Claude Code 2.1.356, `/cost` answers with `num_turns: 0` and `local_command: "cost"`, a held message's empty result has no `local_command`, and `/doesnotexist` answers with `num_turns: 1`.

## Implication

- Do not drop every result with `num_turns === 0`: a pane would stay loading after `/cost`. Do not drop by count alone: Claude can send fewer empty results than the count.
- `offerBatch` in `plugins/dia-claude-code/session.ts` sets `silentResultsRef` to n − 1 before offering any message, replacing what an earlier batch left over. It is set before the first offer because the silent result can arrive before the next offer runs.
- The session drops a `TurnCompleted` only while the count is above 0 and its result has `num_turns: 0` and no `local_command`.
- A `TurnErrored`, a `TurnParked`, a thinking-level restart and a rewind reset the count to 0, so a batch cut short does not swallow a later real turn end.
- The silent-result drop runs before the `abortExpectedRef` suppression, so a silent result does not consume an expected abort.
- Unverified: whether `query.interrupt()` sent right after an offer aborts the turn that offer starts.
