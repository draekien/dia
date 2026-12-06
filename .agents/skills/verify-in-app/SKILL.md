---
name: verify-in-app
description: "Launches the real dia Electron app (dev or packaged build) and drives it over CDP to prove a change works, recording what was run and observed as PR proof. Use when a change needs checking in the running app, before raising a PR, or when the user says \"run the app\", \"verify it in the app\", \"prove it works\"."
argument-hint: "[--build dev|packaged] [behaviour-to-prove]"
---

# Verify a change in the running dia app

Tests show the code does what the tests expect; this skill shows the shipped app does what the change claims. A run of the real app has caught what tests could not: a plugin import that resolved under vitest failed in the packaged build with `Cannot find package 'redis'`. The output is a **proof record** that `raise-pr` copies into the PR body.

## Available scripts

- **`scripts/cdp-eval.mjs`** — evaluates one JavaScript expression in the dia window over CDP once `window.dia` exists, and prints `{"value": ...}` or `{"exception": ...}` as one JSON line. Run `node scripts/cdp-eval.mjs --help` for flags and exit codes. Requires Node 22+ (global `WebSocket`).
- **`scripts/cdp-capture.mjs`** — writes a PNG of the dia window (`screenshot`), or records it for `--seconds` and writes an MP4 (`record`, needs `ffmpeg` on PATH). It captures only the app's page target, never other windows. Run `record` in the background and drive the app with `cdp-eval.mjs` while it records. Run `node scripts/cdp-capture.mjs --help` for flags. `scripts/` paths resolve from this skill's directory; every other command runs from the repo root.

## Verify directory

Every run keeps every file it creates in one directory per checkout, `~/dia-verify/<checkout folder name>`, for example `~/dia-verify/t3-5f48b165` for the worktree `F:/Dev/.worktrees/dia/t3-5f48b165`. Do not create a verify, scratch, fixture or backup directory anywhere else. Runs in two checkouts use two directories, two profiles and two ports, so they can run at the same time.

```sh
ROOT=$(cygpath -m ~/dia-verify/"$(basename "$(git rev-parse --show-toplevel)")")   # C:/Users/<user>/dia-verify/<checkout>
PORT=$(cat "$ROOT/port" 2>/dev/null)
```

Shell variables do not persist between tool calls: start every command with these two lines.

| Path | Holds |
| --- | --- |
| `$ROOT/fixture/` | the throwaway git repo that every pane opens |
| `$ROOT/media/` | screenshots, recordings and `app.log` |
| `$ROOT/port` | the remote debugging port of this run |
| `$ROOT/profile/` | the `--user-data-dir` profile of both builds; dia's own worktrees are under `$ROOT/profile/plugins/dia-worktrees/trees` |
| `$ROOT/build/` | `electron-builder` output (packaged build) |

Start every run with these steps:

1. Run the steps in the "Clean up" section of this skill.
2. Create the fixture and choose a free port:

   ```sh
   mkdir -p "$ROOT/media" "$ROOT/fixture"
   git -C "$ROOT/fixture" init -q && git -C "$ROOT/fixture" commit -q --allow-empty -m init
   node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})" > "$ROOT/port"
   ```

   The port was free when chosen; it is not reserved. If `app.log` shows that the app could not listen on it, choose another and relaunch.

## Clean up

Run these steps at the start of every run, and after `raise-pr` has uploaded the media of the proof record. Stop the app first (see Gotchas).

```sh
ROOT=$(cygpath -m ~/dia-verify/"$(basename "$(git rev-parse --show-toplevel)")")
rm -rf "${ROOT:?}"
KEY=$(printf %s "$ROOT" | sed 's/[^A-Za-z0-9]/-/g')   # C--Users-<user>-dia-verify-<checkout>
rm -rf ~/.claude/projects/"${KEY:?}"-fixture ~/.claude/projects/"${KEY:?}"-profile-*
```

Claude Code keeps the sessions for a working directory in `~/.claude/projects/<key>`, where `<key>` is the directory path with every character other than `A`–`Z`, `a`–`z` and `0`–`9` replaced by `-`. A pane that opens `C:/Users/William/dia-verify/dia/fixture` creates `~/.claude/projects/C--Users-William-dia-verify-dia-fixture`. <!-- unverified against Claude Code documentation: observed in ~/.claude/projects on 2026-11-05 --> The two patterns name only this checkout's fixture and the worktrees in its profile, never another checkout whose folder name starts with this one's (`dia` and `dia-2`).

Completion criterion: `$ROOT` does not exist, and `ls ~/.claude/projects | grep -e "$KEY-fixture" -e "$KEY-profile-"` prints nothing.

## Plan the proof

Before launching anything, write down each behaviour the change claims and the observable value that proves it: a `window.dia` call's return value, an event payload, a file on disk, a `git` command's output, a line in the app log. For a bug fix, include the steps that reproduced the bug, and run them on `main` as well when the before/after contrast is the proof.

For each behaviour a person can see in the window, also name the screenshot or recording that shows it: one screenshot per state, a before/after pair for a state that must survive a restart, a recording of 20 s or less for a sequence of actions. A behaviour with no visible effect (a database row, a log line) keeps a quoted value instead.

Completion criterion: every claimed behaviour has a named observation that would differ if the change were wrong.

## Choose the build

| Build | Use when |
| --- | --- |
| `dev` (unpackaged) | the change is in renderer, host or plugin logic |
| `packaged` | the change touches startup, plugin loading from `out/`, dependencies, native modules, `electron-builder.yml`, or anything outside `out/**` and `plugins/**` |

Both builds run on the scratch profile `$ROOT/profile`, passed with `--user-data-dir`; neither reads or writes the user's own profile under `%APPDATA%/dia`. If `--build` is given, use it. Otherwise pick from the table; when both rows or neither apply, run `packaged`: it is the build users install.

## Run a dev build

1. **Place the window.** When the user asks for the window on a given display, write `$ROOT/profile/window-state.json` before launch; `src/main/window-state.ts` reads it and keeps it only if its title bar lies on a connected display. List the displays with PowerShell `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens`. For a second display whose `Bounds` start at `X=2560`:

   ```sh
   mkdir -p "$ROOT/profile"
   printf '%s' '{"x":2760,"y":120,"width":1800,"height":1100,"maximized":false}' > "$ROOT/profile/window-state.json"
   ```

2. **Build and launch.**

   ```sh
   pnpm exec electron-vite build
   env -u ELECTRON_RUN_AS_NODE pnpm exec electron . --user-data-dir="$ROOT/profile" --remote-debugging-port="$PORT" > "$ROOT/media/app.log" 2>&1 &
   ```

3. **Drive and observe** — see Drive the window. Stop the app when done (see Gotchas).

## Run a packaged build

```sh
pnpm exec electron-vite build
pnpm exec electron-builder --win --dir --config.directories.output="$ROOT/build" --config.win.signAndEditExecutable=false
env -u ELECTRON_RUN_AS_NODE "$ROOT/build/win-unpacked/dia.exe" --user-data-dir="$ROOT/profile" --remote-debugging-port="$PORT" > "$ROOT/media/app.log" 2>&1 &
```

Drive it as in Drive the window, then stop the app (see Gotchas).

## Drive the window

Call `window.dia` through the script. Register listeners on `window` first, act, then read what they collected:

```sh
node scripts/cdp-eval.mjs --port "$PORT" "window.__frames = []; window.dia.onPaneEvent((frame) => window.__frames.push(frame)); true"
node scripts/cdp-eval.mjs --port "$PORT" "window.dia.registerProject('20000000-0000-4000-8000-000000000001', '$ROOT/fixture')"
node scripts/cdp-eval.mjs --port "$PORT" "window.dia.createTab({ projectId: '20000000-0000-4000-8000-000000000001', paneId: '30000000-0000-4000-8000-000000000001', name: null, model: 'claude-sonnet-5', backend: 'dia-claude-code', thinkingLevel: 'off', permissionMode: 'auto', worktree: null, firstMessage: null }); true"
node scripts/cdp-eval.mjs --port "$PORT" "{ const box = document.querySelector('textarea[aria-label=\"Message dia\"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Reply with the word ready'); box.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => document.querySelector('button[aria-label=\"Send\"]').click(), 100); true }"
node scripts/cdp-eval.mjs --port "$PORT" "window.dia.getPaneChat('30000000-0000-4000-8000-000000000001').then((snapshot) => JSON.stringify(snapshot.state.messages))"
```

`createTab` opens the tab and makes it visible; it returns nothing, so do not chain `.then` on it. `permissionMode: 'auto'` lets the session's classifier approve safe `Bash` commands without a permission prompt. Each `__frames` entry is `{ _tag: 'PaneEvent', paneId, seq, event }`, where `event` is a `PaneStreamEvent` such as `PaneAgentEvent` or `PaneToolCallUpdated`. `getPaneChat(paneId)` returns `{ state, seq }`, the Host's `PaneChatState` for the pane; read it before and after a restart to compare what a reopened pane shows with what the live pane showed. The fourth command sends the prompt through the composer: it fills the `textarea` and clicks the action button, whose accessible name is `Send` while no turn runs (`Queue` or `Steer now` during a turn, `Stop` when the composer is empty). The click returns before the turn ends: re-read the collected value until it reaches the expected state, up to a stated limit such as 60 s, and record a timeout as a failed observation. `--timeout-ms` does not bound the expression itself.

Read `src/preload` for the current `window.dia` surface rather than guessing a method's arguments. Open every pane and project at `$ROOT/fixture`, never at this repo or another directory: a `claude` session in any other directory adds a folder to `~/.claude/projects` that "Clean up" does not delete.

Capture each planned screenshot and recording with `cdp-capture.mjs` into `$ROOT/media/`, numbered in the order the PR shows them (`1-imported-workspace.png`, `2-setup.mp4`). Open each file, or a frame extracted with `ffmpeg -ss <s> -i <file.mp4> -frames:v 1 <frame.png>`, and confirm it shows the claimed state before listing it.

Completion criterion: every observation named in the plan was read from the running app, every planned media file exists and shows its state, and every line of `$ROOT/media/app.log` containing `error` or `Unhandled` is listed with whether it is expected.

## Proof record

Return this to the caller (or to the user when run on its own):

```markdown
- Commit `<sha>`, <build: unpackaged | `electron-builder --dir`>, fixture `$ROOT/fixture`.
- <behaviour> → `<absolute path of its screenshot or recording>`, or <observed value, quoted> when it has no visible effect.
- Before the change, the same steps → <media path or observed value> (bug fixes only).
- Not exercised: <claimed behaviour not reached, and why>.
```

## Gotchas

- **`ELECTRON_RUN_AS_NODE` is set in shells started from an Electron-based app.** `electron .` then runs `out/main/index.js` as plain Node and fails with `The requested module 'electron' does not provide an export named 'BrowserWindow'`. Always launch with `env -u ELECTRON_RUN_AS_NODE`.
- **Overriding `APPDATA` does not isolate a build.** Electron resolves `appData` from the Windows known-folder API. Pass `--user-data-dir`.
- **Write Windows paths with forward slashes in expressions** (`'F:/Dev/dia'`); backslashes are lost between the shell and JavaScript.
- **Send prompts through the composer, not `window.dia.sendMessage`.** The composer chooses the send mode (Enter sends in the default mode from `settings.json`, Cmd/Ctrl+Enter in the other) and shows the pane's message queue. A direct `window.dia.sendMessage(paneId, text, mode)` call takes the mode as an argument, so it does not exercise either. To press Cmd/Ctrl+Enter, dispatch a `keydown` with `key: 'Enter'` and `ctrlKey: true` on the `textarea[aria-label="Message dia"]`.
- **Wrap an expression that declares `const` or `let` in a block (`{ ... }`).** `cdp-eval.mjs` evaluates in the page's global scope, so a second run of the same top-level declaration fails with `SyntaxError: Identifier 'box' has already been declared` and the expression does nothing.
- **Events published before a listener registers are not replayed** on the first connection. Register listeners before the action that emits them.
- **`kill $!` does not stop the app.** Electron's main, renderer, GPU and Host processes outlive the shell job. Find the main process by its command line (this run's `--remote-debugging-port` or scratch path) and stop its whole tree: `taskkill //PID <pid> //T //F`. Never stop all `dia.exe` or `electron.exe` processes, which ends the user's own dia window.
- **`electron .` runs the last build.** Rebuild after every source change, or the run proves the old code.
- **A criterion that needs the model to call one specific tool may not be reachable.** The model can ask its own question before calling the tool, and a prompt that tells it to skip confirmation can be blocked by the session's permission classifier. A dia tool call goes through the session's `canUseTool` like any other tool (`plugins/dia-claude-code/session.ts`); cite `plugins/dia-claude-code/session.test.ts` and `plugins/dia-claude-code/tool-server.test.ts` for that behaviour in the proof record instead of driving the model.
- **Claude Code blocks a foreground `sleep 45 && echo done`.** The tool result is `<tool_use_error>Blocked: sleep 45 followed by: echo done. To wait for a condition, use Monitor…`, and the model then reruns the command with `run_in_background: true`, so the tool call ends at once. `sleep 7` and `sleep 8` ran. For a tool call that must run for tens of seconds, ask for a loop of short sleeps in one foreground command: `for i in 1 2 3 4 5 6; do sleep 7; done; echo looped`.
- **Guard every variable in an `rm` target with `${VAR:?}`.** Claude Code refuses an `rm` whose target is a bare expansion such as `"$P/$f"`, because an empty variable would make it a top-level path, and it refuses the whole command line with it, including a `taskkill` earlier in the same line. Write `rm -f "${P:?}/${f:?}"`.
- **A reopened pane does not restore a tool call's `detail`.** `detail` (a subagent's `task_progress` summary, a denial reason) arrives only as a live `PaneToolCallUpdated` signal, which `run_items` does not store. When comparing `getPaneChat` before and after a restart, leave out `startedAt`, `endedAt`, `elapsedSeconds` and `detail`.
- **A sub-agent the model starts with `run_in_background` ends the turn at once.** A criterion about a turn that stays busy while sub-agents run (stall detection, activity line) is not reached. Say in the prompt that each `Agent` call uses `run_in_background: false`, so the turn waits for them.
