# Slim plugin kernel

Issue: draekien/dia#494 and its 20 sub-issues (#206, #475–#493). Scope: layer. Delivered as one pull request with one commit per issue.

Moves every thread, project, run and worktree concept out of `src/` into the plugin that owns it, so that a change to one of those features changes no file under `src/`.

## Requirements

1. Each sub-issue's "Done when" list holds.
2. A profile written by the previous version opens with every project, thread, archived thread, draft, worktree and setting it had.
3. Reloading `dia-chat` during a turn keeps the transcript and the pending requests.
4. When `dia-workspace` fails to load, the Host still starts and the window shows a failure card that names the plugin and offers Try again.
5. With `dia-video` unloaded, a video in a reply and in the File panel is a link.
6. Every other screen looks and works as before.

## Where each contract goes

Each row is one exported module (`plugin.json` `exports`) and holds platform-neutral types, schemas, pure functions, `ServiceKey`s and `HookKey`s (ADR-0059).

| Module | Holds | From |
| --- | --- | --- |
| `dia-agent-adapters/session` | session protocol, permission and thinking modes, `SessionId`, `ConversationMessage`, attention, parking, message queue, attachments, rewind, slash commands, background tasks, context usage, notice links, session tools, tab setup steps, agent events, JSON records | `src/host/session/protocol.ts`, `src/shared/domain/*` (#491, #492) |
| `dia-agent-adapters/models` | adapter status, model catalog, model preferences, `LEGACY_ADAPTER_ID`, pure thinking-level and permission-mode functions | #480 |
| `dia-worktrees/worktrees` | `WorktreeInfo`, `WorktreeOwner`, release outcomes, `Worktrees`, `WorktreesKey` | #491 |
| `dia-workspace/workspace` | `PaneId`, `PaneConfig`, `Project`, `Workspace`, `AgentName`, problems, removal progress, pure queries (`tabOf`, `userProjects`) | #489 |
| `dia-workspace/service` | `WorkspaceService`, `WorkspaceKey` (Host) | #489 |
| `dia-workspace/ui` | `View`, `Draft`, `WorkspaceUi`, `WorkspaceUiKey` (renderer) | #490 |
| `dia-workspace/calls` | the RPCs its Host entry serves | #489 |
| `dia-run-events/events` | stored and `Pane*` events, `CommittedEvent` | #492 |
| `dia-run-events/chat` | `PaneChatState`, `PaneChatSnapshot`, `reducePaneChat`; imports `events` | #492 |
| `dia-run-events/run-events` | `RunEvents`, `RunEventsKey`; imports `events` and `chat` | #492 |
| `dia-run-events/summaries` | `RunSummary`, `foldSummary`, `RunSummariesKey` | #487 |
| `dia-runs/runs` | `Runs`, `RunsKey`, lifecycle hooks, `SystemPromptHook` | #491, #485 |
| `dia-git/git` | adds `Git`, `GitKey` and their types to the existing module | #478 |
| `dia-meta/contract` | meta repo domain, `MetaRepo`, `MetaRepoKey`, `SessionAdditions` | #476 |
| `dia-tools/tool` | `DiaTool`, `diaTool`, `toolText`, `toolError`, `toolImage`, `ToolScope`, `isRunScope` | #486 |

A renderer service key lives in a module named `ui` of its provider: `dia-agent-adapters/ui`, `dia-run-events/ui`, `dia-settings/ui` (also `pluginStatusLabel`), `dia-video/ui`. `dia-workspace/ui` also holds `PROJECT_REGISTERED_EVENT`, `ProjectRegistered` and `REGISTER_PROJECT_REFUSAL_TEXT`. `dia-claude-code-settings/location` holds `CLAUDE_CODE_SETTINGS`, and `dia-chat/elapsed` holds `formatElapsed`.

`directoryKey` normalises a path and names no feature, so it stays in `@dia/plugin`. `withGitOps` and `withMetaRepo` are deleted with their callers in `src/host`.

Allowed imports. An arrow points from the imported module to the module that imports it:

```
dia-agent-adapters/session                               → dia-agent-adapters/models
dia-agent-adapters/{session,models}                      → dia-workspace/{workspace,ui}
dia-worktrees/worktrees                                  → dia-workspace/workspace
dia-workspace/workspace                                  → dia-workspace/{service,calls,ui}
dia-workspace/workspace, dia-tools/tool, dia-meta/contract → dia-agent-adapters/backend
dia-agent-adapters/{session,models}, dia-workspace/workspace → dia-run-events/*
dia-run-events/events                                    → dia-run-events/{chat,summaries,run-events}
dia-run-events/chat                                      → dia-run-events/run-events
dia-agent-adapters/{session,models}, dia-workspace/workspace,
dia-worktrees/worktrees, dia-run-events/*                → dia-runs/runs
```

`dia-worktrees/worktrees` types a pane id as `string`, so it does not import `dia-workspace`. Two plugins may import each other's modules, as `dia-chat` and `dia-files` do; two files may not.

## Host interface

### `@dia/plugin` (kernel)

Removed: `ctx.workspace`, `ctx.renameTab`, `ctx.pluginTools`, and every name the table above moves. Changed:

```ts
interface PluginWindow {
  /** Shows an OS notification. A newer one with the same `id` from the same plugin replaces it. */
  readonly notify: (notification: PluginNotification) => Effect.Effect<void>
  /** The `id` of each notification of this plugin the user clicks. The window is already in front. */
  readonly notificationClicked: Stream.Stream<string>
}
const PluginNotification = Schema.Struct({ id: Schema.String, title: Schema.String, body: Schema.String })

interface PluginControl {
  /** Removes the source override of `name`; `reload` then loads the bundled copy. */
  readonly clearOverride: (name: string) => Effect.Effect<PluginOverrideResult>
}
```

Added: `formatResetTime` and `PluginName`, which the moved chat and notice modules use.

Between Electron main and the Host, `Notify` becomes `{ plugin, notification }` and `ShowAgent` becomes `NotificationClicked { plugin, id }`. The message carries the id and not a callback, so a click after the Host restarted still reaches the plugin. `AgentNotification` is deleted, `src/main/agent-notifications.ts` becomes `notifications.ts`, and the comments in `src/main` and `host-process.ts` that name an agent, a thread or a pane are reworded.

### `dia-workspace`

```ts
/** Projects and their tabs. */
interface WorkspaceService {
  /** The workspace now, then each later one. */
  readonly changes: Stream.Stream<Workspace>
  readonly renameTab: (paneId: PaneId, name: AgentName) => Effect.Effect<void, TabNotFoundError>
  /** Makes `paneId` the visible tab; does nothing when no tab has that id. */
  readonly selectTab: (paneId: PaneId) => Effect.Effect<void>
}
const WorkspaceKey = ServiceKey.make<WorkspaceService>('workspace', isWorkspaceService)
```

`calls.ts` serves the operations of today's workspace RPCs under their present names, plus `FollowWorkspace`, `FollowWorkspaceProblems` and `FollowSaveStatus` streams, each of which starts with the current value. `FollowWorkspace` emits `WorkspaceSnapshot` first and `WorkspaceUpdated` for each later change. The renderer entry calls `SelectTab` for the visible tab on every `WorkspaceSnapshot`, so its session resumes at first load, after the Host restarts and after `dia-workspace` reloads. This replaces the resume on `RunSummariesReplaced`. `CreateTab` fails with a typed `CreateTabFailed` in place of the `PaneCreateFailed` event. A command applies once per `PluginCallAttempt.id`.

`dia-workspace` reads `RunsKey`, `RunEventsKey` and `WorktreesKey` with `whenProvided`, never with `inject`, because neither plugin may wait for the other. It loads as `eager`. While no run event log is provided it logs an archive event and drops it.

`Runs.changes` carries only changes published after a subscriber starts. Each time `dia-workspace` subscribes, it then reads the session id and permission mode of every tab's run from `Runs.list`, so a change made while it reloaded is not lost.

### `dia-run-events`

```ts
/** The one-line status of every tab. */
interface RunSummaries {
  readonly changes: Stream.Stream<ReadonlyMap<PaneId, RunSummary>>
}
const RunSummariesKey = ServiceKey.make<RunSummaries>('runSummaries', isRunSummaries)

const FollowRunSummaries: Rpc // snapshot, then one RunSummaryChanged per change
```

The workspace ref holds `Option<Workspace>` and is `none` until `WorkspaceService.changes` first emits. No workspace is not an empty workspace: while the ref is `none`, `dia-run-events` keeps every stored activity line and every summary, and only adds or updates lines. It deletes a line only when a received workspace no longer holds a pane that an earlier received workspace held. A test starts the plugin with no `WorkspaceKey`, folds one event, and checks that the copied lines are still stored.

`RunEvents.readAfter`, `Replay` and `ReplayLimits` are removed: only the kernel's per-pane replay used them.

### `dia-runs`

```ts
/** Adds lines to a run's system prompt. The operation returns the lines dia itself adds. */
const SystemPromptHook = HookKey.make<
  { readonly runId: string; readonly directory: string },
  ReadonlyArray<string>
>('runs.systemPrompt')
```

`dia-video` calls `ctx.intercept(SystemPromptHook, (_input, next) => Effect.map(next, (lines) => [...lines, VIDEO_PROMPT]))`.

`dia-runs` builds `plugin_override`, `plugin_reload` and `plugin_clear_override` from `ctx.plugins`. `ctx.plugins.reload` already runs the reload in a kernel fiber that outlives the plugin that asked for it.

## Renderer interface

### `@dia/renderer-plugin` (kernel)

Added, with `mediaLabel` and `localMediaUrl` for `dia-video`:

```ts
/**
 * `atomOf(service)`'s value while a plugin provides `key`, else `absent`. `atomOf` must return the
 * same atom for the same service and arguments; an atom with a parameter is an `Atom.family` member.
 */
function useServiceAtom<S, A>(key: ServiceKey<S>, atomOf: (service: S) => Atom.Atom<A>, absent: A): A

/**
 * Whether plugin `name` can supply what it provides. It is `starting` until both of its entries
 * settled, and `failed`, with the message to show, when either entry failed, waits for another
 * plugin, needs a restart or is not loaded. `retry` loads both entries again.
 */
function usePluginHealth(name: string):
  | { readonly state: 'starting' }
  | { readonly state: 'ready' }
  | { readonly state: 'failed'; readonly message: string; readonly retry: () => void }
```

Kept: the shared UI library, slots, hooks, `callHost`, `followHost`, `atomRegistry`, `useTheme`. Every thread, project, draft, adapter, settings, palette, updater and chat member is removed.

### Services

| Key | Provider | Value |
| --- | --- | --- |
| `WorkspaceUiKey` | `dia-workspace` | atoms `workspace`, `view`, `drafts`, `problems`, `saveProblem`, `projectsFolder`; `actions` |
| `RunSummariesUiKey` | `dia-run-events` | atom `summaries` |
| `AgentAdaptersUiKey` | `dia-agent-adapters` | atoms `adapters`, `status(adapter)`, `models(adapter)`, `preferences(adapter)`, `disabledPermissionModes(adapter, cwd)`; `setPreferences`; component `PermissionModeItems`. The module also exports `modelCatalogsAtom` and `modelPreferencesAtom`, which build one atom over several adapters |
| `SettingsUiKey` | `dia-settings` | `open(location?)`, `close()` |
| `PluginListKey` | `dia-settings` | atom `plugins` |
| `VideoKey` | `dia-video` | component `Video` with props `{ path, alt?, size }` |

A service carries atoms because atoms made in an exported module would exist twice when a user overrides the provider with a folder (the bundled copy and the folder's copy).

```tsx
const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
const ui = useProvided(WorkspaceUiKey)
<Button onClick={() => ui?.actions.newThread()} />
```

### Slots

| Slot | Declared by | Filled by |
| --- | --- | --- |
| `layout.windowStatus` (list) | `dia-layout` | plugin loading (`dia-settings`), update state (`dia-updater`), palette button (`dia-command-palette`) |
| `layout.breadcrumbs` (list, props `{ paneId }`) | `dia-layout` | worktree chip of an archived thread (`dia-worktrees`) |
| `chat.composerStatus` (list, props `{ paneId }`) | `dia-chat` | worktree chip (`dia-worktrees`) |
| `settings.general` (list, `{ id, order, label, component }`) | `dia-settings` | rows of Settings › General: send mode and transcript width (`dia-chat`), usage limit (`dia-claude-code-settings`), theme (`dia-settings`) |
| `plugin-failed.actions` (single) | kernel | the Open Plugins button (`dia-settings`) |

`dia-updater` adds the About dialog, the About command, and the version and update entries of the status bar itself, so nothing shares `AboutDialog`.

`InstallNotice` moves into `dia-chat`, its only user; `installProblem` is a pure function in `dia-agent-adapters/models`.

`StepStatusIcon` stays in the shared UI library: it draws one of five states and names no feature.

## Preload

`window.dia` keeps the members that Electron main or the plugin registry serves: updater, version, files, title bar, plugins, activities, startup log, and the new `storedSettings`. It loses every member that calls a plugin or a moved RPC, and the pane cursors. Plugins call `callHost`, `callHostWhenServed` and `followHost` instead. All resend a call for 30 seconds under one id while the Host connection is down. `callHostWhenServed`, added by #480's commit, does so while the plugin is not serving too, as the members it replaces did; commands and values read while dia starts use it. `RUNS_PLUGIN` and `AGENT_ADAPTERS_PLUGIN` are deleted.

## Startup

| Question (#488) | Answer |
| --- | --- |
| Order | A plugin states what it needs and the kernel opens it when that is provided; the kernel holds no ordered list. `plugin.json` `inject` makes the whole plugin wait; `ctx.whenProvided` makes one part of its setup wait. Both run inside the startup phase, before `HostReady`. `dia-run-events` opens its database, provides `RunEventsKey` and serves its calls in its own setup. Its projection reads a workspace ref that starts as `none`; `ctx.whenProvided([WorkspaceKey], …)` follows `WorkspaceService.changes` into the ref, and the ref keeps its last value when the key is withdrawn. That setup sets the ref to the first value before it returns, so the ref is filled when `pluginsSettled` succeeds, which is when `dia-runs` first resumes a run. When `dia-workspace` failed to load, turns added outside dia are imported at the next start that loads it. No new manifest field. A registry test loads a plugin that injects a key before its provider in name order, and checks that it is `Loaded` before the eager plugins are reported settled. |
| Tables | The plugin copies its rows once. `host.db` is attached and only read; the copy and its marker commit in one transaction. |
| Electron main to plugin | `NotificationClicked { plugin, id }`. `dia-notifications` uses the pane id as `id` and calls `WorkspaceService.selectTab`. |

`dia-layout` calls `usePluginHealth('dia-workspace')`. While that is `failed` and `workspace` is undefined, it draws `PluginFailed` with the plugin's name, the message and Try again, which calls `retry`. While `workspace` is undefined for another reason it draws the startup stream. The hook is in the kernel because the plugin registry runs once in the Host and once in the renderer, and only the kernel sees both. Tests cover a Host entry and a renderer entry that fail in setup.

## Stored data

| Data | From | To |
| --- | --- | --- |
| projects, tabs, worktrees of tabs, sessions, visible tab, import resolutions | `host.db` | `plugins/dia-workspace/data.db`, rows copied unchanged, unreadable rows included |
| `workspace.json`, `workspace.imported.json` (versions before `host.db`) | profile root | read by `dia-workspace`: the first is imported when the copy left no workspace row, the second lists tabs an import skipped |
| folder moves already applied | `path_move_acks`, owner `host:workspace` | a kernel migration copies the rows to owner `dia-workspace`; the old rows stay |
| `activity.json` | profile root | `plugins/dia-run-events/data.db`, copied once |
| projects folder | `settings.json` | `plugins/dia-workspace/data.db`, copied once |
| theme, send mode, transcript width | `settings.json` | renderer `localStorage`, copied once |
| drafts, last target | `localStorage` | unchanged keys |
| open new-thread page, open page | memory | `sessionStorage`, so they survive a reload of `dia-workspace` |

The kernel settings store decodes only `pluginOverrides` and writes back every other key as it read it, so no copy loses its source. `window.dia.storedSettings()` calls a read-only `GetStoredSettings` RPC that returns the other keys. The theme provider and `dia-chat` call it only while their `localStorage` key is absent. They write the key only when the answer holds a value that decodes and the key is still absent, so a choice made meanwhile is kept. A failed call, a missing value or a malformed file writes nothing, and the next start asks again.

The theme provider reads `localStorage` before the first paint. The control stays in `dia-settings`; the value stays with the provider, because ADR-0116 keeps the provider in the kernel and a second copy could differ.

`kernel-migrations.ts` keeps the migrations of the workspace tables: a profile that skips versions needs them before the copy. Its constant `workspaceTables` is renamed; the applied key `1_workspace` is not.

## Chat state

`dia-chat` holds the pane atoms. Each follows `FollowRunChat`: a `RunChatSnapshot` replaces the state, a `RunEventCommitted` with a higher sequence is folded with `reducePaneChat`. An `AgentEvent` is wrapped as `PaneAgentEvent`; `PaneModelChanged` gets its display name from `AgentAdaptersUiKey`. The rewind atom reads its outcome and the agent's attention from the same stream. Pending requests are part of the snapshot, so a reload of `dia-chat` shows them again. A `RunChatSnapshot` after the first ends a running rewind as `idle`, as a history reload does today.

`SubscribeEvents` carries platform events only (`PluginStatusChanged`, `ActivitiesChanged`, `PluginBundlesChanged`), and takes no cursors.

## Build fault

`vite/plugin-exports.ts` `resolveId` returns a path with backslashes on Windows, and Vite then bundles an exported module twice. #490's commit returns forward slashes, with a test that one id results from both import forms.

## Versions

`PLUGIN_API_VERSION` is `0.3.0` from the first commit that removes an export, and every shipped `plugin.json` names it. `PROTOCOL_VERSION` changes once.

## Commit order

488, 206, 483, 477, 478, 476, 475, 486, 485, 481, 480, 487, 484, 493, 482, 479, 489, 490, 491, 492. #479's commit moves theme, send mode, transcript width and the usage limit row; the projects folder follows in a second commit after #490, because it moves to `dia-workspace`. Each commit passes `pnpm typecheck`, `pnpm lint` and `pnpm test`, so a type leaves `src/` in the commit that removes its last importer in `src/`, whichever issue names it: the session vocabulary moves in #492's commit with the protocol, and `project.ts` and `model-preferences.ts` in #491's commit with `runs-seam.ts`.

#493 comes before #489 and holds every change to the notification messages: `Notify { plugin, notification }`, `NotificationClicked { plugin, id }` and `notificationClicked`. #489's commit then makes `dia-notifications` select the tab of a clicked notification.

## ADRs

| ADR | Decision | Amends |
| --- | --- | --- |
| 0117 | `dia-workspace` owns projects and tabs in its own database; startup order comes from `inject` and `whenProvided`; main reaches a plugin by plugin name and notification id | 0043, 0078, 0081, 0087, 0116 |
| 0118 | A contract lives in the plugin that provides it; the kernel defines no service key except the slots it draws | 0062, 0066 |
| 0119 | Plugins share renderer state as atoms under a service key; Settings opens through a service; renderer-only settings live in `localStorage` | 0063, 0083, 0112 (`PluginFailed` draws a kernel slot) |
| 0120 | `dia-runs` builds the `plugin_*` tools and offers a system prompt hook | 0074 |

## Design Rationale

**A service of atoms, not shared modules** — one instance exists whichever copy of the provider runs, and an absent provider is a value the consumer handles.

**Order from what a plugin needs, not a new `provides` field** — the registry already opens a waiting plugin when its key appears. A second mechanism would state the same fact twice.

**Drafts with the view, not with chat** — opening a new thread reads drafts, and a workspace change completes them. In `dia-chat` they would make `dia-workspace` depend on the plugin that draws it.

**The updater owns its entries** — sharing the dialog would expose its open state to two plugins.

**Copy, not move** — an interrupted update starts the copy again, and an older dia still opens its data.

## Departures from the issues

| Issue | It says | This design | Reason |
| --- | --- | --- | --- |
| #479 | projects folder → `dia-threads` | `dia-workspace` | `registerProject` opens the picker there |
| #479 | theme choice → `dia-settings` | the kernel theme provider's `localStorage`; the control stays in `dia-settings` | the first paint reads it, and a second copy could differ |
| #479 | usage limit resume → `dia-claude-code-settings` | the same, as a row of `settings.general` | the control stays on the General page |
| #482 | `openCommandPalette` → a service | no service | its only caller, the header button, moves into `dia-command-palette` |
| #490 | drafts → `dia-chat` or `dia-threads` | `dia-workspace` | the view and `newThread` read them |
| #491 | the session vocabulary moves in this issue | it moves in #492's commit | `protocol.ts` and `pane-chat.ts` import it until then |

## Not included

A visual redesign; new features; any capability ADR-0116 keeps in the kernel.

## Known differences

- With no layout plugin loaded, the notice no longer shows the update button, the plugin loading indicator or the palette button.
- A thread that an agent opens while `dia-workspace` reloads does not get a tab. Today the workspace cannot reload.
- On the first start after the update a light theme shows as dark until the Host answers, as on every start today. Later starts show the right theme at once.
- When the stored theme cannot be read, the window follows the system theme. Before, it stayed dark.
- With `dia-settings` not loaded, the status bar does not show "N plugins failed to load", and a button that opens Settings does nothing.
- Reloading `dia-run-events` by hand sets every thread status to idle until that thread's next event.
- A stored `PaneCreateFailed` run event no longer decodes; it is logged and left out of the transcript.

## Refinement Record

Round 1 (18 findings).

**Applied**
- *Correctness* — `run-events` and `chat` imported each other; `events` is now its own module.
- *Correctness* — `worktrees` and `workspace` imported each other through `PaneId`; the import graph is redrawn.
- *Correctness* — types moved while kernel files still imported them; a type now moves with its last importer.
- *Correctness* — exports missing from the kernel (`formatResetTime`, `PluginName`, `mediaLabel`, `localMediaUrl`).
- *Correctness* — send mode, transcript width, usage limit, projects folder, install notice, `pluginStatusLabel` and `formatElapsed` had no home.
- *Correctness* — `path_move_acks`, `workspace.json` and `workspace.imported.json` were missing from Stored data.
- *Correctness* — run changes were lost during a reload of `dia-workspace`.
- *Correctness* — `dia-workspace` and `dia-run-events` could wait for each other.
- *Correctness* — a rewind outcome could be missed between two subscriptions.
- *Least astonishment* — the failure card covered `Failed` only.
- *Correctness* — the preload, #493's comments, #489's identifier rule and #488's test were not covered.
- *Project rules* — a kernel slot amends ADR-0112; departures from the issues are listed.

**Applied with another fix**
- *Correctness* — `inject` holds back the renderer entry of `dia-run-events`. Proposed: give the renderer key the name `workspace`. Applied: `whenProvided` in the Host entry.
- *Deep modules* — send mode and transcript width were proposed as a service of `dia-chat`. Applied: `dia-chat` adds rows to `settings.general`, so no other plugin reads its preferences.

Round 2 (9 findings).

**Applied**
- *Correctness* — a second run of a `whenProvided` setup calls `ctx.database` twice, which is a defect. `dia-run-events` no longer waits for the workspace; its projection follows it.
- *Correctness* — `dia-meta/meta-repo` is the name of the Host implementation; the contract is `dia-meta/contract`.
- *Define Errors Out of Existence* — the settings copy had no path through the preload and no rule for a failed read or a choice made meanwhile.
- *Correctness* — the import graph lacked the edges of `runs`, `backend` and `ui`.
- *Correctness* — `directoryKey`, `CLAUDE_CODE_SETTINGS` and the project-registered event had no home.
- *Minimize Complexity* — `CommandPaletteKey` had no consumer; deleted.
- *Correctness* — `useServiceAtom` now states that `atomOf` returns a stable atom.

**Applied with another fix**
- *Correctness* — a renderer entry of `dia-workspace` that fails showed the startup stream forever. Proposed: a hook and a separate `reloadPlugin`. Applied: one hook, `usePluginHealth`, whose `failed` value carries `retry`.

Round 3 (5 findings).

**Applied**
- *Define Errors Out of Existence* — an absent workspace read as an empty one erased every stored activity line.
- *Correctness* — nothing resumed the visible thread's session after a reconnect once `RunSummariesReplaced` is gone.
- *Correctness* — #489 removes the target of `ShowAgent`, so the notification messages change in that commit.
- *Project rules* — ADR-0078 and ADR-0081 are amended too.

**Applied in part**
- *Correctness* — the workspace ref was not guaranteed to be filled when runs resume. The guarantee is applied. Catching up a transcript after `dia-workspace` failed and later loads is not: a thread cannot be opened in that state, and the next start imports the turns.
