---
status: accepted
date: 2026-12-15
decision-makers: William Pei
---

# `dia-checkout-sync` fetches every project's checkout on a schedule and fast-forwards it when no work can be lost

## Context and Problem Statement

A new worktree starts from a freshly fetched `origin/<base>` (`plugins/dia-worktrees/git-ops.ts:185-212`, ADR-0083), but a project's own checkout stays where the user last pulled it. A thread without a worktree, the file list and the branch picker then read an old `main`. How does dia keep each project's checkout current without the user pulling, and without changing files an agent or the user is working on?

## Decision Drivers

* A sync never discards or merges work: no uncommitted change, local commit or other branch is touched.
* A sync never changes files under a run that is in a turn or has a background task.
* The user can see, without opening each project, which checkouts were synced and why the others were not.
* Every git process runs in `plugins/dia-git/git.ts` (`plugins/dia-git/no-other-git.test.ts`).

## Considered Options

* A Host plugin with a timer that runs git through `GitKey`
* A dia routine (`dia-schedules`) that starts an agent run to sync
* `git pull --ff-only` instead of fetch followed by a fast-forward

## Decision Outcome

Chosen option: "a Host plugin with a timer that runs git through `GitKey`", because a sync is a few git commands and needs no model turn, and only a fetch followed by a separate fast-forward leaves a point to check for a busy run.

* A new plugin `dia-checkout-sync` (ADR-0077 naming) syncs every user project with `isGitRepo: true` when it starts and then every 5, 15 or 30 minutes, or never, as the user sets on Settings › Checkout sync. The setting is app-wide.
* A sync fetches `origin`. It fast-forwards the checkout to `origin`'s default branch (`origin/HEAD`) only when the checkout has that branch checked out, has no tracked changes, has no local commits `origin` lacks, and no busy run has the checkout as its `cwd`. Otherwise it records why it did not.
* When `origin/HEAD` is missing after the fetch, the sync creates it from `origin`'s advertised `HEAD`, unless `followRemoteHEAD` is `never`; see `docs/designs/checkout-sync.md`.
* `Git` gains `fastForward(cwd, rev)` (`git merge --ff-only`); `Git.merge` always makes a merge commit. `PLUGIN_API_VERSION` is incremented with it.
* The plugin adds its own status bar entry, as ADR-0090 requires of the plugin that owns the state: `Checkouts: 2 synced, 1 skipped`, with each project's outcome in its tooltip.
* `docs/designs/checkout-sync.md` specifies the checks, the outcomes and the UI.

### Consequences

* Good, because a thread without a worktree starts on `origin`'s current default branch when the checkout was clean.
* Good, because a checkout with work in it is never changed, and the tooltip names the reason.
* Bad, because dia now runs `git fetch` against every project's `origin` without a user action, 12 times an hour per project at the default interval.
* Bad, because a run that becomes busy after the busy check and before the fast-forward starts is not seen.

## Pros and Cons of the Options

### A Host plugin with a timer that runs git through `GitKey`

* Good, because it costs no model turn and follows the polling precedent of `dia-pull-requests` (`POLL_INTERVAL`, `plugins/dia-pull-requests/pull-requests.ts:24`).
* Bad, because the `Git` seam gains a method, which increments the plugin API version.

### A dia routine (`dia-schedules`)

* Good, because it needs no new plugin code.
* Bad, because every sync starts an agent run and spends a model turn on what a few git commands do.

### `git pull --ff-only`

* Good, because it is one command.
* Bad, because it follows the branch's configured upstream, which may not be `origin`'s default branch, and it leaves no point between the fetch and the merge to check for a busy run.
