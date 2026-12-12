---
status: accepted
date: 2026-12-12
decision-makers: William Pei
---

# `Runs` calls plugin hooks when a run's directory is created and before its thread ends, and lets a plugin hold a run's turns

## Context and Problem Statement

`dia-runs` owns every agent session (ADR-0074), and no plugin can act when a thread's working directory is created or before the thread ends; the `Runs` seam (`src/host/services/runs-seam.ts`) has no such hook. `dia-thread-scripts` (ADR-0104) must run setup scripts when a directory is created, keep the thread's first message queued until blocking scripts finish, show the thread as failed when one fails, and run teardown scripts after the run stops and before its worktree is released (ADR-0101). How do plugins take part in a run's lifecycle?

## Decision Drivers

* Hooks fire for threads, not for routines or delegated runs started with `Runs.start`.
* A hold or failure a plugin sets ends when that plugin is reloaded or closed.
* Teardown scripts of several minutes do not block other threads from opening.
* The thread's queued messages stay visible and editable while held, and Send now still sends.

## Considered Options

* Lifecycle hooks, `end` and a scoped `holdRun` on `Runs`
* Hooks inside `dia-worktrees` around worktree create and release
* The kernel runs the scripts between `runs.open` and `runs.send` in `createTab`

## Decision Outcome

Chosen option: "Lifecycle hooks, `end` and a scoped `holdRun` on `Runs`", because only `dia-runs` sees every directory a thread gets, including threads without a worktree, and owns the session whose queue must be held.

| Member | Contract |
| --- | --- |
| `addLifecycleHook(hook)` | Scoped. `directoryCreated(directory)` runs in `open`, for a run opened in a tab, when dia created its directory: a new worktree, a worktree folder recreated on reattach, a new run without a worktree, or a run marked with `markDirectoryCreated`. It receives the run's scope. `ending(directory)` runs from `end` |
| `markDirectoryCreated(runId)` | Sets the run row's `directory_created` flag; the next `open` fires `directoryCreated` and clears it. The kernel calls it when unarchiving recreated a worktree folder |
| `end(runId)` | Scoped. Closes the run, then runs every `ending` hook outside the open lock. Until the caller's scope closes, `open` and `ensureLive` refuse the run and another `end` runs no hook. The kernel closes the scope after `retire`, or after a failed worktree removal so a retry runs teardown again |
| `holdRun(runId, { failure? })` | Scoped. While open, the run's session dispatches no turn from its queue; Send now dispatches its message. With `failure`, the run shows as failed (`Errored`) until the scope closes. Holds nest |

* `AgentSession` gains a scoped `holdTurns`; `dia-claude-code`'s message queue gains `paused` and a `released` transition, and `PaneMessageQueueChanged` gains `paused`.
* The kernel's `retireTab` calls `runs.close` under `sessionStartLock`, then `runs.end` outside it, then releases the worktree. `removeProjectItems` calls `runs.end` before `runs.retire`.
* `RUNS_FUNCTIONS` lists the new members, and `PLUGIN_API_VERSION` is bumped.

The design is `docs/designs/thread-scripts.md`, section "3. Run lifecycle hooks and turn hold".

### Consequences

* Good, because any plugin that prepares or cleans up a thread's directory uses the same hooks.
* Good, because a reloaded plugin cannot leave a run paused or failed.
* Bad, because the `Runs`, `AgentSession` and Claude Code queue contracts grow, and every adapter implements `holdTurns`.

## Pros and Cons of the Options

### Hooks inside `dia-worktrees`

* Bad, because a thread in the project checkout has no worktree, so its scripts would never run.

### The kernel runs the scripts in `createTab`

* Bad, because `createTab` adds the tab only after `runs.open` returns, so the thread would not appear until blocking scripts finished.
* Bad, because the kernel would depend on a feature plugin's behaviour.
