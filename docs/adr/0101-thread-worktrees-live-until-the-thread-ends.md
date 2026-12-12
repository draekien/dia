---
status: accepted
date: 2026-12-12
decision-makers: William Pei
---

# A thread's worktree stays on disk until the thread is archived or deleted

## Context and Problem Statement

`dia-runs` acquires a thread's worktree in `provision` with `Effect.acquireRelease`, so closing the run's scope releases the worktree (`plugins/dia-runs/run-registry.ts`). The registry closes every run when its scope closes (`closeAll`), which happens at every quit, every `dia-runs` reload and every session end. `git worktree remove` without `--force` also deletes ignored files, so each quit deletes a thread's `node_modules` and build output, and the next start reattaches a fresh checkout. Setup scripts (ADR-0104) would have to rerun on every start. When should a thread's worktree be removed?

## Decision Drivers

* A thread's working directory keeps its ignored files (`node_modules`, build output) between dia sessions.
* Teardown scripts run once, when the thread ends, and never at quit.
* The worktree ledger (ADR-0073) keeps deciding what happens to a worktree with changes.

## Considered Options

* Release the worktree only when the thread is archived or deleted
* Keep releasing at every run close, and rerun setup scripts on every reattach
* Keep releasing at every run close, and run teardown scripts at every release

## Decision Outcome

Chosen option: "Release the worktree only when the thread is archived or deleted", because it is the only option that keeps a thread's directory intact across restarts without running setup or teardown scripts at every start and quit (user decision, 2026-12-12).

* `provision` acquires the worktree with no release finalizer. `Runs.close` ends the run's session; its row, status and worktree stay.
* The kernel releases a thread's worktree through `removeWorktree` (`src/host/services/pane-workspace.ts`) in three places: `retireTab` (archive and delete), `removeProjectItems` (project removal), and `createTab` when adding the tab fails after `runs.open` created the worktree.
* Unarchiving a thread reattaches its worktree from its branch when the folder is gone.

This amends ADR-0073 (worktrees were removed at pane close and at quit) and ADR-0074 (`Runs.close` released the run's worktree). The design is `docs/designs/thread-scripts.md`.

### Consequences

* Good, because a thread resumes after a restart with its installed dependencies and build output.
* Good, because quit no longer runs `git worktree remove` for every open thread.
* Bad, because worktrees of threads that stay open accumulate on disk until the user archives or deletes the threads.
* Bad, because `dia-creator` threads also keep their worktrees until their tabs are archived or deleted. Its `reattachUnmerged` still works: `reattachWorktree` returns at once for a folder that is still a registered worktree (`plugins/dia-worktrees/git-ops.ts`).

## Pros and Cons of the Options

### Keep releasing at every run close, and rerun setup scripts on every reattach

* Good, because no code in the release path changes.
* Bad, because every start reruns `pnpm install` and similar scripts for every open thread.

### Keep releasing at every run close, and run teardown scripts at every release

* Bad, because quit waits for every open thread's teardown scripts.
* Bad, because setup must still rerun on every start.
