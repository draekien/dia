# The Agent SDK reads a background command's output through an undeclared method

**Date:** 2027-01-01

## Context

Dev server links (issue #500) need the output of a running background command. No SDK message carries it: `task_notification.output_file` arrives only when the task ends.

## Reasoning / Learning

In `@anthropic-ai/claude-agent-sdk` 0.3.311, `sdk.mjs` defines `Query.getTaskOutput(taskId)`, which sends the `get_task_output` control request. `sdk.d.ts` declares the request and its response and not the method. It returns at most the last 8 KiB. Background Bash and PowerShell commands both report `task_type: 'local_bash'` (checked with claude 2.1.356).

## Implication

An SDK upgrade can remove or rename the method without a type error. `plugins/dia-claude-code/task-urls.test.ts` asserts that it exists; if that test fails after an upgrade, find the replacement before changing the test.

## Stopping a command when a session closes

`query[Symbol.asyncIterator]()` returns the SDK's message generator, whose `finally` runs `Query.cleanup()`. `Stream.fromAsyncIterable` calls `return()` on it when the session's fiber is interrupted, so the query is closed before the release step and `stopTask` is never delivered. `plugins/dia-claude-code/session.ts` passes the stream an iterable with no `return`.

On Windows, closing the query does not stop background commands: when the CLI has not exited after the SDK's grace period, the SDK kills the CLI process only (read from `sdk.mjs` 0.3.311, not a documented contract).
