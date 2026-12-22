# A reused worktree name stopped every workspace save

**Date:** 2026-12-23

## Context

Threads created over 5.5 hours were missing after a restart. `main.log` held 214
`Two tabs share worktree` errors.

## Reasoning / Learning

- `findAvailableWorktreeName` checks the folder on disk and the branch in one repository. The
  worktrees folder is shared by every project, so an archived thread's adjective-noun name (folder
  removed, branch in another repository) was free again.
- The worktree ledger cannot reserve names: it deletes `Removed` rows after seven days.
- `WorkspaceStore.save` refused the whole workspace for one shared value.
- Ignoring archived tabs in that check was rejected: deleting the archived thread releases its
  worktree path, which would remove the folder the newer thread runs in.

## Implication

Generated worktree names carry the date and 32 random bits. `save` leaves out only the later tab's
shared value and returns it as a `SaveOmission`. A check that `save` makes must not fail the whole
write for one tab.
