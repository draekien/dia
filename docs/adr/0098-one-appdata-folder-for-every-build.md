---
status: "accepted"
date: 2026-12-06
decision-makers: William Pei
---

# Keep every build's profile under `%APPDATA%/dia`, with one dev profile per worktree

## Context and Problem Statement

Each build of dia keeps its `userData` in a folder named after the app: stable in `%APPDATA%\dia`, nightly in `%APPDATA%\dia-nightly` (ADR-0044) and every unpackaged dev build in `%APPDATA%\dia-dev`. The single-instance lock is scoped to `userData`, so two dev builds started from two worktrees cannot run at the same time, and `verify-in-app` backed up and restored the shared `dia-dev` profile around each run, so two runs could not overlap (issue #356). Main also overwrote `--user-data-dir` in dev. Where does each build keep its profile, and how do existing profiles get there?

## Decision Drivers

* Two dev builds from two worktrees run at the same time, each with its own window, workspace and `host.db`.
* `verify-in-app` runs in two worktrees at once without touching the user's profiles.
* One folder holds every build's data, so it is found and backed up in one place.
* Existing dev and nightly threads, their worktrees and their Claude Code transcripts survive the change.
* A newer build never changes the files of the stable profile (ADR-0044).

## Considered Options

* One `%APPDATA%/dia` folder: stable at its root, `nightly/`, `dev/`, and `dev/profiles/<worktree>`
* Keep the sibling folders and add `dia-dev-<worktree>` folders
* Keep `%APPDATA%\dia-dev` for every dev build and only honour `--user-data-dir`

## Decision Outcome

Chosen option: "One `%APPDATA%/dia` folder", because it is the only option that gives each worktree its own profile with no flags and keeps every build's data in one folder.

| Build | `userData` | Earlier folder, moved on first start |
| --- | --- | --- |
| Stable (packaged `dia`) | `%APPDATA%\dia` | none |
| Nightly (packaged `dia-nightly`) | `%APPDATA%\dia\nightly` | `%APPDATA%\dia-nightly` |
| Dev, main checkout | `%APPDATA%\dia\dev` | `%APPDATA%\dia-dev` |
| Dev, linked worktree (`.git` is a file) | `%APPDATA%\dia\dev\profiles\<worktree folder name>` | none |
| Any build with `--user-data-dir=<dir>` | `<dir>` | none |

`src/main/profile.ts` decides the folder and moves the earlier folder before `app.setPath('userData')` and before the single-instance lock. The Host records the move as a `PathsMoved` (ADR-0078), so `host.db` paths, git worktree links and `~/.claude/projects` folders follow it. The design is `docs/designs/profile-location.md`.

### Consequences

* Good, because each worktree's dev build holds its own single-instance lock and runs beside the others.
* Good, because `verify-in-app` gives each run a scratch profile through `--user-data-dir` and no longer backs up the user's dev profile.
* Good, because the nightly and dev threads move with their worktrees and transcripts.
* Bad, because `%APPDATA%\dia\nightly` and `%APPDATA%\dia\dev` sit inside the stable profile's folder. The stable build does not read them, and its own files are unchanged.
* Bad, because a `claude mcp add` command that `dia-tools` handed out for dev or nightly before the move names the endpoint file under the earlier folder; an agent registered with it must run the new command.
* Bad, because a dev worktree's profile starts empty: the shared `dia-dev` data moves to the main checkout's profile.

## Pros and Cons of the Options

### One `%APPDATA%/dia` folder

* Good, because one folder holds every build's data.
* Bad, because a worktree build that starts before the main checkout creates `dia\dev`, so the move must swap the `profiles` folder aside and back.

### Sibling `dia-dev-<worktree>` folders

* Good, because each move is one rename.
* Bad, because `%APPDATA%` gains one folder per worktree.

### Honour `--user-data-dir` only

* Good, because no folder moves.
* Bad, because two dev builds still collide unless each is started with a flag.

## More Information

* Supersedes the `userData` part of ADR-0044's Identity row. The nightly `appId`, `productName`, package name and updater cache are unchanged.
* Issue: https://github.com/draekien/dia/issues/356.
