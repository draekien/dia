# A worktree removed at quit leaves an empty directory, and resume then skips the reattach

**Date:** 2026-10-24

## Context

While verifying Phase 4 step 4 (`git-ops` plugin), a packaged build created a worktree pane, completed a turn, and was quit gracefully (`Browser.close` over CDP). The next launch resumed the pane's session and the agent remembered the earlier prompt, but `git worktree list` showed no worktree for the pane.

## Reasoning / Learning

- At quit, `GitOps.removeWorktree` ran 135 ms after `Closing query`, and `git worktree remove --force` exited 255. The warning `Standard worktree remove failed, trying with --prune` followed, then `Pruned pane worktree`. The worktree directory had lost its contents but remained on disk as an empty directory; I did not identify which process held it (the likely holder is the exiting `claude` process, whose working directory is the worktree).
- `git worktree prune` removed the registration of the now-incomplete worktree, so the branch `dia/<slug>` exists with no worktree.
- On the next launch `reattachWorktree` found the path present and logged `Worktree path already present; skipping reattach (crash-orphan recovery is out of scope)`. The resumed session started with `cwd` set to the empty directory, so the agent resumed with its transcript but without the repository's files.
- The same sequence occurred on `main` at `a2502a8` (before `git-ops` became a plugin), with identical log lines and exit code 255, so the plugin move did not cause it.
- A `reload` of `git-ops` with a worktree pane open did not break teardown: `closePane` afterwards ran the real removal (`Standard worktree remove failed … exitCode 128`, then prune, 128 because the registration was already gone), not the inert `Left a pane worktree on disk` path.

## Implication

Fixed in `reattachWorktree` (`plugins/dia-worktrees/git-ops.ts`; the plugin was then named `git-ops`): it lists the repository's worktrees with `git worktree list --porcelain`, skips only a path that is registered, re-adds into an existing empty directory, and fails for a non-empty unregistered directory. In a packaged build the relaunch then showed the pane's worktree registered again. The removal itself still exits 255 on Windows each time (also on `closePane`).

The empty directory also made Remove Project fail (2026-10-31, #95): `closePane` removed and pruned the worktree, so the `WorktreeItem` step ran `git worktree remove` on an unregistered path (exit 128), the directory stayed, and every "Remove again" failed the same way. An `rmdir` of the directory succeeded once the agent's process had exited. `releaseWorktree` (`plugins/dia-worktrees/git-ops.ts`) now deletes a directory git no longer lists, retrying every 250 ms for up to 3 s while the deletion fails; a directory that still cannot be deleted becomes a `Leftover` ledger row (`docs/reasoning/2026-12-11-git-worktree-remove-unregisters-after-failed-delete.md`). The window is 3 s because the Agent SDK force-kills its process about 2 s after closing its input (`spawnClaudeCodeProcess` in `sdk.d.ts`); it was chosen when `closeAll` still removed worktrees one after another within the Host's 10 s `SHUTDOWN_TIMEOUT`.

Options considered before the fix:

- Wait for the session process to exit before `removeWorktree`: not done. It needs an exit signal from `Query.close()`, which was not checked, and it would not repair a worktree left by a crash.
- Make `reattachWorktree` treat an unregistered path as absent: done, as described above. It repairs a failed removal and a crash alike.

Follow-up on the removal side, done by ADR-0101: quit and closing a run no longer remove the worktree; only archiving or deleting the thread does. The reattach fix stays as the backstop for a crash.
