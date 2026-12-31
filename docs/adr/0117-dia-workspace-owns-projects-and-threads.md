---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# A `dia-workspace` plugin owns projects and threads, and the kernel reads no plugin's state at startup

## Context and Problem Statement

The kernel holds projects and tabs (`PaneWorkspace`, `WorkspaceStore`), about 3,000 lines in `src/host`, and gives them to plugins as `ctx.workspace` and `ctx.renameTab`. ADR-0116 keeps in the kernel only what a plugin cannot do. Three things stood in the way (issue #488): the Host builds the workspace before it loads a plugin, the tables are in the kernel's `host.db`, and a clicked OS notification selects a tab through the kernel.

## Decision Drivers

* A change to a thread or project feature changes no file under `src/`.
* An interrupted update loses no project, thread or worktree.
* The Host starts even when the workspace does not load.

## Considered Options

* `dia-workspace` owns the data, copies its rows once, and other plugins wait for its service
* A plugin manifest field that lists what a plugin provides, from which the kernel computes a load order
* Keep the store in the kernel and move only its operations

## Decision Outcome

Chosen option: "`dia-workspace` owns the data, copies its rows once, and other plugins wait for its service", because the registry already opens a waiting plugin when a key it needs is provided.

* **Order.** A plugin states what it needs. `plugin.json` `inject` makes the whole plugin wait, both entries; `ctx.whenProvided` makes one part of its setup wait. Both settle before the Host reports ready. Two plugins never wait for each other: `dia-workspace` reads the runs, run event and worktree services with `whenProvided`, and a consumer that has not received a workspace treats it as unknown, not as empty.
* **Data.** The workspace tables are copied from `host.db` to `plugins/dia-workspace/data.db`. `host.db` is attached and only read. The rows and the marker that the copy is done commit in one transaction. The rows stay in `host.db`, so an older dia opens with the data from before the update.
* **Electron main to a plugin.** `ctx.window.notify` takes `{ id, title, body }`. A click arrives on `ctx.window.notificationClicked` of the plugin that sent it, as the `id`. The message carries the id and not a callback, so a click after a Host restart is delivered.
* **Failure.** When `dia-workspace` does not load, the Host starts and `dia-layout` shows a card that names the plugin and offers Try again.

This ADR amends:

* ADR-0043: the workspace is no longer in `host.db`.
* ADR-0078: the owner of the paths in the workspace is `dia-workspace`, not the kernel.
* ADR-0081: `Tab.owner` is in the schema of `dia-workspace`.
* ADR-0087: a Host plugin renames a tab with `WorkspaceService.renameTab`; `ctx.renameTab` is removed.
* ADR-0116: the kernel's notification operation names no thread.

### Consequences

* Good, because the workspace can be reloaded, replaced and overridden like any plugin.
* Good, because a failed workspace no longer stops the Host.
* Bad, because every reader handles a workspace that is not there yet.
* Bad, because a thread that an agent opens while `dia-workspace` reloads gets no tab.

## Pros and Cons of the Options

### A manifest field from which the kernel computes a load order

* Good, because the order is visible in the manifests.
* Bad, because it repeats what `inject` and `whenProvided` state.

### Keep the store in the kernel and move only its operations

* Good, because no data moves.
* Bad, because a new thread field still changes the kernel.

## More Information

* Design: `docs/designs/slim-plugin-kernel.md`.
* Copy precedent: `plugins/dia-run-events/handover.ts`.
