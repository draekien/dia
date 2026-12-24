# A test that runs real git needs a suite timeout longer than 5 s

**Date:** 2026-12-24

## Context

`plugins/dia-worktrees/folder-move.test.ts` exceeded vitest's 5000 ms default in some full runs of `pnpm test` on Windows ([#445](https://github.com/draekien/dia/issues/445)).

## Reasoning / Learning

Measured on Windows 11, 16 logical CPUs, git 2.47.1.windows.2, with per-process timings from `GIT_TRACE2_EVENT=<directory>`.

* The test had no hang, retry or single slow step. Its usual 2 to 2.6 s was spread over about eight `git` commands, each taking 60 to 460 ms.
* In one run the whole suite took 140 s instead of 55 s, the same commands took several times longer, and 13 tests failed: `folder-move`, 10 in `dia-meta/meta-repo.test.ts` (both at 5000 ms), and one each in `dia-meta/meta-push.test.ts` (30000 ms) and `dia-checkpoints/host.test.ts` (its own `Effect.timeout('5 seconds')`). The cause of the slowdown was not found.
* Git's `core.fsmonitor=true`, set in the system and user config on that machine, applies to every temporary repository a test creates: one suite run started 210 `git fsmonitor--daemon` processes. It is not the main cause of the timeouts: three runs with it disabled through `GIT_CONFIG_COUNT` took 51 to 53 s against 55 to 58 s with it enabled.

## Implication

A `describe` whose tests run real `git` passes `{ timeout: 30_000 }`. `folder-move.test.ts` does not set `core.fsmonitor`, so it checks that `stopFsmonitors` allows the rename only on a machine whose git config enables the daemon.

Real-`git` suites still on the 5000 ms default, none of them seen to fail: `plugins/dia-runs/workspace-prompt.test.ts`, `plugins/dia-worktrees/worktree-include.test.ts` and `src/host/services/project-entries.test.ts`.
