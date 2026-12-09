# What the Claude Agent SDK reports about plan limits

**Date:** 2026-12-09

## Context

The Plan limits card (`docs/designs/plan-limits-card.md`) shows the account's session and weekly usage for the Claude Code adapter. The SDK reference at https://code.claude.com/docs/en/agent-sdk/typescript.md documents neither source dia reads, so the shapes below come from probes run against Agent SDK 0.3.311 and Claude Code 2.1.336.

## Reasoning / Learning

- `Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` answers on an idle query that has started no turn (one probe took 2.2 s). The SDK changelog dates the call to 0.3.169 and `model_scoped` to 0.3.191.
- Its reply carries `rate_limits_available` and `rate_limits` with the windows `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` and `model_scoped[]`. Each window has `utilization` as a percentage from 0 to 100 and `resets_at` as an ISO 8601 string. The reply also carries `limits[]`, `spend` and other fields dia does not read.
- A `rate_limit_event` message in a session carries `rate_limit_info.unifiedWindows.five_hour` and `unifiedWindows.seven_day`. There `utilization` is a fraction from 0 to 1 (`0.42` means 42%) and `resetsAt` is in epoch seconds, not milliseconds. The observed event had no top-level `utilization`; its unit when present is unverified.
- The two sources use different units for the same quantity. `plugins/dia-claude-code/plan-usage.ts` converts both to a percentage from 0 to 100 and ignores an event fraction outside 0 to 1 with a warning.
- The usage call is the only source of per-model windows; events never change them.

## Implication

The method name says the call may change without notice. dia reads it by name through `Reflect.get` and fails with `Claude Code has no usage call` when it is missing, so the card keeps working from `rate_limit_event` alone. After an SDK upgrade, re-run a probe in `~/dia-verify/<checkout>` and compare the reply with the decoder in `plugins/dia-claude-code/plan-usage.ts`.
