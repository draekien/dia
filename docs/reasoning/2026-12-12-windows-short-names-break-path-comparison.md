# A Windows 8.3 short name makes two paths to one folder compare unequal

**Date:** 2026-12-12

## Context

CI on `windows-2025-vs2026` failed `git-ops-release.test.ts` (`expected [ 'WorktreeKept', … ] to deeply equal [ 'LeftOnDisk', … ]`) while it passed locally. The log showed `listedBefore: 'no'` for `C:\Users\RUNNER~1\AppData\Local\Temp\dia-release-trees-…\fix-login`. `os.tmpdir()` on the runner returns the 8.3 short name `RUNNER~1` of `runneradmin`, and `git worktree list --porcelain` prints the long path, so the worktree dia had just created did not match any listed path.

## Reasoning / Learning

- Changing slashes and lower-casing a drive path (`comparablePath` in `plugins/dia-worktrees/git-ops.ts`) does not make a short name equal its long name.
- `fs.realpath` and `fs.realpathSync` keep a short name: `C:/PROGRA~1/Git` → `C:\PROGRA~1\Git`. `fs.realpath.native` expands it: → `C:\Program Files\Git`.
- Effect's `FileSystem.realPath` calls `NFS.realpath.native` on `win32` (`@effect/platform-node-shared/src/NodeFileSystem.ts`, `realPath`), so it expands short names. It fails for a path that does not exist.
- The mismatch is a safety problem, not only a test failure: `deleteWorktreeDirectory` decides from the listing whether git still holds the folder, and a short-name path read as "not listed" lets a recursive delete run on a registered worktree. The same holds for the guard that compares the path with the source repository.
- To reproduce locally, set `TMP` and `TEMP` to the short name of a folder whose long name has a space (`dir /x` shows it, for example `DIASHO~1` for `dia short name probe`) and run `pnpm exec vitest run plugins/dia-worktrees/git-ops-release.test.ts`.

## Implication

Compare two Windows paths only after `FileSystem.realPath` on each, falling back to `path.resolve` when the path does not exist. `git-ops.ts` does this through `resolvedPath`/`canonicalPath` in `listedIn`, `requireNotProtected` and `isRegisteredWorktree` (reattach). The lock-holder script (`lock-holders.ps1`) expands the folder and each process's current directory with `GetLongPathNameW`, which also needs the path to exist.
