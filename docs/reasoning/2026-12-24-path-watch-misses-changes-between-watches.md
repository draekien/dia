# `pathChanges` stopped following a path that changed while it was switching watches

**Date:** 2026-12-24

## Context

`plugins/dia-skills/directory.test.ts` "emits the skills of a directory removed and created again" timed out in the full `pnpm test` run on Windows during a release preflight, and in some runs of the file alone.

## Reasoning / Learning

`pathChanges` replaces one watcher with another when its path is removed or created. A change made between the two watchers produces no event, so every switch must check the filesystem **after** the new watcher is installed, or must not depend on the old state.

Three places did not:

- After the watch on a removed path ended, `pathChanges` followed the path again only if it was still missing. A path created again before that check (which runs on the next stream pull, after the last value has been processed) ended the stream. It now always follows the path again after a removal.
- While the path was missing, `pathChanges` watched the parent and waited for an event naming the path. A directory created after the `stat` and before the parent watch was installed produced no such event, and the non-recursive parent watch reports nothing for later writes inside it. It now checks `fs.stat(path)` on the parent watch's first emission and on each later one.
- A watch that failed with `NotFound` ended the stream when the path existed again by the next check, and a failed parent watch ended it without any emission. `pathChanges` now follows the path again after a `NotFound` watch failure.

Raising the test timeout would not have helped: in both cases nothing was ever going to emit.

Still open: a path removed and created again before `targetRemoved` calls `fs.exists` leaves the watch on the old directory in place. In the dev build on Windows, a directory recreated 0 or 1 ms after its removal stopped being followed in 3 of 10 trials (8 of 10 before these fixes); at 2 ms and more, all 30 trials kept following it.

## Implication

Test a watch switch by forcing the order: change the path inside the stream consumer, or wrap `FileSystem.watch` to change it just before the watcher is installed. `directory.test.ts` has a test of each, and wraps `FileSystem.watch` to fail once for the watch failures.
