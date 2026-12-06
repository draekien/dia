# Running the dev build alongside installed production

**Date:** 2026-07-20

## Context

Dogfooding needs the dev app (`electron-vite dev`) to run at the same time as an
installed production dia. Launching both produced Chromium/profile "conflict"
exceptions (LevelDB / cache / singleton locks).

## Reasoning / Learning

Every persistent path — `host.db`, `settings.json`, `worktrees/`, and
Chromium's *own* profile, cache, and `SingletonLock` files — is derived from
`app.getPath('userData')`, which is keyed off the app name. Both builds resolve
to the same name (`package.json` `name` and electron-builder `productName` are
both `dia`), so both point `userData` at `%APPDATA%/dia` and collide at the
filesystem layer. There was no `requestSingleInstanceLock`, so nothing rejected
the second process cleanly — it just fought over the shared profile. (The log
file was already split — dev writes repo-local `dia.log` — which is exactly the
kind of isolation `userData` was missing.)

Fix, at module top level *before* `whenReady` and before any `getPath('userData')`:

- `isDev` → `app.setName('dia-dev')`, then `app.setPath('userData', …)` to a folder that is not production's. Since ADR-0098 that folder comes from `src/main/profile.ts`: `%APPDATA%/dia/dev` for the main checkout and `%APPDATA%/dia/dev/profiles/<worktree>` for a linked worktree (nightly uses `%APPDATA%/dia/nightly`). `appData` is the roaming root (`%APPDATA%`), *not* name-derived.
- `requestSingleInstanceLock()` after `setPath`; if not acquired, `app.quit()`, and guard the `whenReady` body with an early `return` so a losing instance never creates a window / touches the profile before quit lands. A `second-instance` handler restores+focuses the existing window.

The single-instance lock is keyed to `userData`, so dev and prod hold *separate* locks and coexist, each dev worktree holds its own, while a second launch of the *same* build and checkout focuses the first.

## Implication

Each dev profile is separate from production, so prod history does not appear in dev. Any future name/`productName` change must keep `profileOf` in step. This bootstrap runs before the Effect logger exists, so it uses plain Electron calls; `src/main/index.ts` logs the profile outcome once the logger runs.
