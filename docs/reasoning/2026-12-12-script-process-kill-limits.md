# Closing a scope stops a script's process tree only while its shell runs

**Date:** 2026-12-12

## Context

`dia-thread-scripts` (ADR-0104) runs setup and teardown scripts with `ChildProcess.make` from `effect/process` and stops them by closing their scope. A dev server started by a setup script keeps files in the worktree open, and the worktree is removed after teardown (ADR-0101).

## Reasoning / Learning

Read from `@effect/platform-node-shared/src/NodeChildProcessSpawner.ts` (header comment and `killProcessGroup`) in the installed packages:

- Closing the scope of a spawned process signals its process group. On Windows the spawner runs `taskkill` on the tree while the leader (the shell) is running. A descendant that outlives the leader is left running.
- On POSIX the spawner sends `SIGTERM` and, without `forceKillAfter`, waits for the leader to exit with no time limit. A script that ignores `SIGTERM` then blocks the scope close, and every close that waits on it (run close, quit).
- `env` replaces the inherited environment unless `extendEnv: true` is set (`effect/src/process/ChildProcess.ts`), so a script started with only `DIA_*` variables gets no `PATH`.

## Implication

- Start every script with `forceKillAfter`, `stdin: 'ignore'` and `extendEnv: true`.
- On Windows, a background process that detaches from its script's shell (for example `Start-Process`) is not stopped when the thread ends, and can still hold files in the worktree; the worktree ledger records the folder as `Leftover`.
