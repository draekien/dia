# `git worktree remove` unregisters a worktree whose directory it could not delete

**Date:** 2026-12-11

## Context

Archiving or deleting a thread released its worktree, git exited non-zero, and the thread's worktree directory stayed on disk with its files. dia then recorded the row as `Removed` and offered no way to delete the folder. On Windows the usual cause is a process whose current directory, or an open file, is inside the worktree (a dev server, a terminal, an editor).

## Reasoning / Learning

`remove_worktree` in git's `builtin/worktree.c` does its checks first and deletes second:

1. Every refusal `die()`s before anything is deleted: a locked worktree, a failed validation, modified or untracked files (`check_clean_worktree`), and a `git status` that fails.
2. After `check_clean_worktree` passes, git runs `delete_git_work_tree`, then `delete_git_dir`, even when `delete_git_work_tree` failed. Deleting the admin directory under `.git/worktrees/` is what unregisters the worktree.

So when a non-forced `git worktree remove` exits non-zero, these two states tell the cases apart:

| `git worktree list` before | after | Meaning |
| --- | --- | --- |
| lists the path | lists the path | git refused before deleting anything; the tree may have changes |
| lists the path | does not list it | git checked the tree clean, then failed to delete files; nothing in the folder is uncommitted work |
| does not list it | — | an earlier remove already unregistered it |

Reproduced on Windows with git 2.47.1: a child process started with its `cwd` inside the worktree makes `git worktree remove` exit non-zero, and `git worktree list` no longer shows the path. `git-ops-release.test.ts` ("git unregisters the worktree and the directory is reported as left on disk") holds that reproduction.

Ruled out: running `git status --porcelain` after the failure to decide whether deleting is safe. Once git has removed the admin directory, `git status` in the folder no longer runs against the worktree, so it cannot tell clean from dirty.

`git worktree remove` can also start a `git fsmonitor--daemon` for the tree when `core.fsmonitor` is set, and that daemon then holds the directory. dia stops it first and passes `-c core.fsmonitor=false` to the remove.

## Implication

`releaseWorktree` lists the worktrees before and after the remove and routes by the table above (`docs/designs/worktree-leftovers.md`). A folder git unregistered but could not delete becomes a `Leftover` ledger row with the deletion error as its reason. dia retries it once at start, and Settings › Worktrees offers Delete files. Delete files deletes only under dia's trees folder, and only a path that `git worktree list` does not show.
