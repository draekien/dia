---
status: accepted
date: 2026-12-13
decision-makers: William Pei
---

# `RunLifecycleHook` gains `opened`, called with the run's scope each time a tab opens the run

Amends ADR-0103.

## Context and Problem Statement

ADR-0103 gives a plugin the run's scope only in `directoryCreated`, which `dia-runs` calls once per working directory it creates. `dia-thread-scripts` adds the finalizer that stops a thread's setup scripts and releases its holds in that scope. When a thread closes and reopens, no hook receives the new run's scope, so a setup batch started by Retry after the reopen keeps running, and keeps the thread held, after the thread closes again (draekien/dia#394). Design criterion 15 of `docs/designs/thread-scripts.md` requires Retry after a reopen. How does a plugin learn the scope of every open of a run?

## Decision Drivers

* Work a plugin starts for a run stops when that run closes, for every open of the run, not only the first.
* A plugin added or reloaded while a thread is open still stops that thread's work when it closes.
* Hooks fire for threads, not for runs started with `Runs.start` (ADR-0103).
* No plugin can add finalizers to a run's scope except through a hook `dia-runs` calls.

## Considered Options

* An `opened` hook on `RunLifecycleHook`
* `Runs.runScope(runId)` returning the live run's scope
* Refusing Retry after a reopen

## Decision Outcome

Chosen option: "An `opened` hook on `RunLifecycleHook`", because it gives a plugin the scope of each open at the moment the run becomes live, in the same shape as `directoryCreated`, and keeps the run's scope out of reach outside a hook call.

`opened(directory)` is called with the run's scope each time `open` for a tab makes a run live, before `directoryCreated` and before `open` returns. `addLifecycleHook` calls the new hook's `opened` for each run a tab opened that is still live, under the open lock, so no open is missed or seen twice. A hook must not call `open`, `close`, `end`, `retire` or `addLifecycleHook`. A hook that dies is logged and does not fail `open` or `addLifecycleHook`.

### Consequences

* Good, because a Retry batch started after a reopen stops when the thread closes again.
* Good, because a reloaded `dia-thread-scripts` receives the scope of every thread that is already open.
* Bad, because every `RunLifecycleHook` implementation must add `opened`, and the plugin API version changes (0.0.60).
* Bad, because each reload of a hook's plugin adds one finalizer to each open run's scope until that run closes.

## Pros and Cons of the Options

### An `opened` hook on `RunLifecycleHook`

* Good, because `dia-runs` decides when a plugin receives a scope, as for `directoryCreated`.
* Good, because the replay in `addLifecycleHook` covers runs opened before the hook was added.
* Bad, because the hook runs under the open lock, so a slow `opened` delays other opens.

### `Runs.runScope(runId)` returning the live run's scope

* Good, because it adds no hook member.
* Bad, because any plugin could add finalizers to any run's scope at any time.
* Bad, because a plugin must look the scope up again around every reopen, and a reopen between the lookup and the use leaves the work in a closed scope.

### Refusing Retry after a reopen

* Good, because it changes no seam.
* Bad, because it contradicts design criterion 15 of `docs/designs/thread-scripts.md`: a quit or reload during setup leaves `ScriptStopped` with Retry.

## More Information

* `src/host/services/runs-seam.ts` (`RunLifecycleHook.opened`), `plugins/dia-runs/run-registry.ts` (`runOpenedHooks`, `addLifecycleHook`), `plugins/dia-thread-scripts/lifecycle.ts` (`opened`).
* `docs/designs/thread-scripts.md` sections 3 and 4.
