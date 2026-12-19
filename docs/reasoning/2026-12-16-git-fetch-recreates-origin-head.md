# git fetch recreates a missing origin/HEAD from Git 2.48

**Date:** 2026-12-16

## Context

`plugins/dia-checkout-sync/sync-checkout.test.ts` "skips a checkout whose origin/HEAD is not set" ran `git remote set-head origin --delete`, then `syncCheckout`, and expected `Skipped { NoDefaultBranch }`. It passed on the development machine (Git 2.47.1) and failed in CI (runner image `windows-2025-vs2026`, Git 2.56.1) with `UpToDate`.

## Reasoning / Learning

`syncCheckout` runs `git fetch --prune origin` before it reads `origin/HEAD`. From Git 2.48.0, `fetch.followRemoteHEAD` (overridden per remote by `remote.<name>.followRemoteHEAD`) defaults to `create`: "Create `remotes/<name>/HEAD` if a ref exists on the remote, but not locally. An existing symbolic-ref will not be touched." (https://git-scm.com/docs/git-config, https://raw.githubusercontent.com/git/git/master/Documentation/RelNotes/2.48.0.adoc). The fetch therefore restored the deleted `origin/HEAD`, and the checkout synced.

`never` means "Never create or modify the `remotes/<name>/HEAD` symbolic-ref." Git 2.47.1 accepts the key and ignores it. The test now sets `remote.origin.followRemoteHEAD never` before deleting `origin/HEAD`, so the outcome is the same on both versions.

`create` does not touch an existing `origin/HEAD`, so an `origin/HEAD` that names a branch `origin` deleted is still left in place by a fetch, and that case still reaches `NoDefaultBranch` on both versions.

## Implication

On Git 2.48 and later the fetch creates a missing `origin/HEAD`; on older Git, `syncCheckout` creates it after the fetch with `Git.createMissingRemoteHead`. A test of that method calls it directly, because on Git 2.48 and later the fetch has already created the ref. A test that depends on the state of `refs/remotes/<name>/HEAD` after a fetch must pin `remote.<name>.followRemoteHEAD`, because CI's Git version is newer than a developer's.
