# Claude Code plugin and marketplace management

Scope: layer. Spans `plugins/dia-claude-code` (adapter host), `plugins/dia-claude-code-settings` (renderer) and `plugins/dia-agent-adapters` (Adapters settings page).

## Name and Purpose

Lets the user manage the Claude Code marketplaces and plugins of their own install from dia, at `user`, `project` and `local` scope.

## Delivery

Three stacked PRs:

1. `feat/tabbed-adapter-settings`: add the shadcn `tabs` component, export it from `@dia/renderer-plugin` and bump `PLUGIN_API_VERSION` and the `api` of every shipped `plugin.json`; adapter panels declare tabs; the existing Claude Code settings become the Overview and Models tabs; ADR.
2. Plugins and Marketplaces tabs: read, add, refresh, remove, install, enable, disable, update, uninstall.
3. Plugin option form and "Reload running threads".

PR 2 adds `ReadClaudePlugins`, `ChangeClaudePlugins`, `claude-plugins.read` and `change`, and the Plugins and Marketplaces screens. PR 3 adds `ReadClaudePluginOptions`, `SaveClaudePluginOptions`, `ReloadClaudeSessions`, `readOptions` and `saveOptions`, `live-sessions.ts`, the `session.ts` registration, the *Options* row action, the form opened after install, and *Reload running threads*.

## Interface

### Adapter tabs (PR 1, `plugins/dia-agent-adapters/slots.ts`)

```ts
export interface AdapterTab {
  readonly id: string
  readonly label: string
  readonly component: ComponentType
}

export interface AdapterPanel {
  readonly id: string
  readonly order: number
  readonly label: string
  readonly statusLine: ComponentType
  readonly tabs: readonly [AdapterTab, ...AdapterTab[]]
}
```

`AdapterPanel.component` is removed. The page draws one header (adapter `Select` plus the selected adapter's `statusLine`), then the tab list, then the selected tab inside its own `PluginBoundary`. The adapter row list is removed, so other adapters' status lines are no longer visible at once (the user approved this layout). Tabs use only components exported by `@dia/renderer-plugin`. A settings section is `<adapter>` or `<adapter>/<tab>`: the page reports the chosen tab, so reopening Settings shows it, and a caller can open a tab (the composer's "Manage models" opens `dia-claude-code/models`). Choosing another adapter shows its first tab. The page draws each tab inside its centred column. The breadcrumb stays `Settings > Adapters > <adapter>`.

### Plugin calls (PRs 2 and 3, `plugins/dia-claude-code/calls.ts`, listed in `exports` of its `plugin.json` and, from PR 2, in the `include` of `tsconfig.plugin-exports.json` and `tsconfig.web.json` (ADR-0059))

```ts
const Argument = NonEmptyString not starting with '-'
const PluginId = Argument matching name@marketplace
const Scope    = 'user' | 'project' | 'local'
const Target   = Union(
  TaggedStruct('UserTarget', {}),
  TaggedStruct('ProjectTarget', { directory }),
  TaggedStruct('LocalTarget', { directory }))

ReadClaudePlugins      { directory: optional } -> ClaudePluginInventory
ReadAvailableClaudePlugins { directory: optional } -> ReadonlyArray<AvailablePlugin>
ChangeClaudePlugins    { change: ClaudePluginChange } -> ChangeResult
ReadClaudePluginOptions { plugin: PluginId, directory: optional } -> ReadonlyArray<OptionField>
SaveClaudePluginOptions { plugin: PluginId, directory: optional, values: Record<string, Schema.RedactedFromValue(Schema.String)> } -> void
ReloadClaudeSessions   {} -> { reloaded: number, failed: number, pluginErrors: number }

ClaudePluginChange = Union(
  AddMarketplace     { source: Argument, target: Target }
  RefreshMarketplace { name: Argument, directory: optional }
  RemoveMarketplace  { name: Argument, directory: optional }
  Install            { plugin: PluginId, target: Target, acceptedCommand: optional sha256 }
  Uninstall          { plugin: PluginId, target: Target }
  Update             { plugin: PluginId, target: Target, acceptedCommand: optional sha256 }
  SetEnabled         { plugin: PluginId, enabled: boolean, where: Union(
                         TaggedStruct('DecidingScope', { directory: optional }),
                         TaggedStruct('OnlyMeInProject', { directory })) })

ChangeResult = Union(
  Changed               { message: string, scope?: Scope }
  CommandApprovalNeeded { command: string, sha256: string })
```

Every call's declared error is `ClaudePluginsFailed { message: string }` (a `Schema.TaggedError`); `callHost` can also fail with `PluginNotServing` or `PluginCallInvalid`, and the tabs show both. In `ClaudePluginsFailed`, `message` is the CLI's `message`, or its stderr when it printed no result line, or why Claude Code could not be started.

### Key data structures

```ts
ClaudePluginInventory {
  installed: { id, name, marketplace, enabled: boolean, scopes: NonEmptyArray<{ scope: 'user'|'project'|'local'|'managed', version }>, errors: string[] }[]   // one row per plugin
  available: { id, name, marketplace, description?, version? }[]
  marketplaces: { name, origin: string, installedPlugins: PluginId[] }[]
}
OptionField { key, title, description, kind, required: boolean, choices?: string[], default?, configured: boolean,
              secret: Union(TaggedStruct('Sensitive', {}), TaggedStruct('Plain', { value: string })) }
```

- `installed` holds only `user` and `managed` installs, plus `project` and `local` installs whose `projectPath` is the requested `directory`. `@builtin`, `session` and `synced` entries are dropped. `projectPath` is compared after path normalisation. A `managed` scope has no enable, update or uninstall control.
- `origin` is the marketplace's `repo`, `url` or `path`.
- `installedPlugins` is every installed plugin of that marketplace across all projects, for the removal confirmation.
- `OptionField.kind` is the CLI's `type`; the full set of values is unverified, and an unknown value is drawn as a text input.
- `DecidingScope` passes no `--scope`, so the CLI writes the scope that currently decides the value. `OnlyMeInProject` passes `--scope local`.

## Internal Decomposition

In `plugins/dia-claude-code`:

- **claude-plugins.ts**: owns everything about the `claude plugin` command line: arguments, working directory, JSON shapes, which exit-1 results are not failures. Exposes `read`, `change`, `readOptions`, `saveOptions`.
- **live-sessions.ts**: every running session's SDK `Query`; `register(query, onCommands)` for the query's scope. `reload` calls `reloadPlugins()` on each and passes the response's `commands` to `onCommands`, which the session emits as `SlashCommandsAvailable`.
- **calls.ts**: the schemas and `Rpc` definitions above.
- `host.ts` serves the calls with `ctx.serve`; `session.ts` registers each query it opens with `live-sessions`.

In `plugins/dia-claude-code-settings`: one file per tab (`overview-tab.tsx`, `models-tab.tsx`, `plugins-tab.tsx`, `marketplaces-tab.tsx`); the Plugins tab has an Installed view and a Browse view (see Screens). It calls the host with `callHost('dia-claude-code', …)` (ADR-0074).

## Behaviour

- The executable comes from `ClaudeInstall.resolve` (ADR-0037); a `.js` path is run with `node`, as `health.ts` does.
- A command runs in the directory its call or `Target` carries, and in the adapter's data directory when it carries none. The project picker lists the workspace's registered projects; with none, `project` and `local` are disabled.
- The child process environment has `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION` and `CLAUDE_CODE_ENTRYPOINT` removed, because the CLI ignores `--accept-command` inside a Claude Code session; with either of the first two set it does so (observed on 2.1.356).
- Changes and option saves run one at a time (one semaphore), because they write the same files.
- `CallPlugin` is resent after a lost connection and the first run is not cancelled. The `ChangeClaudePlugins` handler records each `call.id` with its running or finished result, success or failure; a call with a recorded `id` waits for and returns that result without running the CLI again. The record lasts as long as the plugin is loaded. `already_in_goal_state` is also returned as `Changed`.
- Reloading or unloading `dia-claude-code` during a change blocks plugin loads for 30 s, then interrupts the change and kills the CLI, so the change may be partly applied. The page then reads the inventory again and says so (ADR-0055).
- Each command logs its arguments, cwd, exit code and duration with Effect loggers. Stdin is never logged.
- Timeouts: 60 s for reads, 5 min for changes.
- Reads (`list`, `marketplace list`, `configure`) parse the whole of stdout, which is pretty-printed. Change commands print a result line, and only the last stdout line is parsed.
- Option values are sent to `claude plugin configure --values-stdin` on stdin and are never logged. Only fields the user edited are sent. `saveOptions` replaces each sent value of four or more characters found in the CLI's message with `<redacted>`; shorter values are left, because replacing a value such as `5` rewrites unrelated numbers. A refused save prints `{ refused: { option?, message } }` and exits 1; that `message` is the failure.
- Uninstall and marketplace removal ask for confirmation in the renderer. The uninstall confirmation says the plugin's saved data is deleted; the marketplace confirmation lists its installed plugins and says it is removed from every scope.
- `CommandApprovalNeeded` shows the command; accepting repeats the change with `acceptedCommand`.
- After a `project` change the page says to commit `.claude/settings.json` to use it in worktrees; after a `local` change, to add `.claude/settings.local.json` to `.worktreeinclude`.
- `ReloadClaudeSessions` calls `reloadPlugins()` on each live query, each with a 60 s timeout, and counts failures; one failure does not stop the others. The registry belongs to one load of the plugin, so threads opened before `dia-claude-code` was last reloaded are not reached, and the result text says so (ADR-0065).

## Screens

- The selected project is held in one atom in `plugins/dia-claude-code-settings/hooks/use-selected-project.ts`; the Plugins and Marketplaces tabs both show the picker, and it survives switching tabs.
- **Installed**: one row per plugin with its scopes and an enable toggle that sends `DecidingScope`. With a project picked, the row menu also offers *Enable/Disable only for me in this project* (`OnlyMeInProject`) and *Install at another scope*. `Uninstall` and `Update` ask which scope when there is more than one. Every row has an *Options* action, which says so when the plugin has none.
- **Browse**: searches name, description and marketplace, sorts by name, and renders the first 100 matches with the total count (this machine has 7,251 available entries). An entry also in `installed` is marked Installed with its scopes. `available` omits some installed plugins, so *Install at another scope* on the Installed row is the route that always works.
- After `Install` returns `Changed`, the page reads the plugin's options and opens the form if a field is `required` and not `configured`.
- Every option field is a single-line control: a list when the CLI gives `choices` (it does for booleans), otherwise a text input, masked for a sensitive option. Values are sent as strings.
- Both tabs show *Reload running threads* and its result after any `Changed`.
- An adapter with no panel shows `pluginStatusLabel` in the header and says it has no settings.

## Design Rationale

**The CLI, not settings files or the SDK.** The SDK has no plugin management API, and editing `enabledPlugins` does not install anything.

**One `change` call with a union.** Every change has the same result, errors, serialisation and resend behaviour; a union keeps those in one place.

**`Target` carries its directory.** A `project` change without a directory cannot be represented.

**The adapter tracks live queries itself.** `AgentBackend` and `AgentSession` do not change, so other adapters need no plugin concept.

**Tabs belong to the panel.** A tab cannot name an adapter that does not exist, and a panel always has at least one tab.

## Rejected Alternatives

- Passing the main checkout's `enabledPlugins` to worktree sessions: the user chose to accept git's behaviour.
- Agent tools for plugin management: the user chose UI only.
- A separate list slot for tabs: it would allow a tab for an unregistered adapter, and no second contributor exists.
- Adding `reloadPlugins` to `AgentSession`: Claude-specific, and needs a kernel path from Settings to every session.

## Unverified

- `reloadPlugins()` connects a newly installed plugin's MCP server: on 2.1.356 the running session had started the server before the reload ran (see `docs/reasoning/2026-12-24-claude-plugin-cli-behaviour.md`).

## Refinement Record

**Round 1, all applied:** reads are pretty-printed, so only change commands parse the last line; resent changes deduplicated by `call.id`; `SetEnabled` made a union; lease interruption on reload stated; `callHost` errors; live-session registry limit and per-reload timeout; `tabs` component added to PR 1; cwd rule; `installCount` removed; `OptionField` secret union and `default`; option saves under the same semaphore; command logging; stderr redaction; `calls.ts` naming; `managed` rows; adapter row list removal stated.

**Round 2, all applied:** install at another scope from an Installed row; options form opened after install; reload passes `commands` to sessions; one installed row per plugin; Browse search and render limit; shared project atom; fuller removal confirmations; adapter without a panel; single-line option strings; `pluginErrors`.

**Round 3, all applied:** `calls.ts` in both tsconfigs; PR 2 and PR 3 split stated; atom file is `.tsx`; every `plugin.json` `api` bumped.

**Rejected:** none. **Escalated:** none.
