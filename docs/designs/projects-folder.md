# Projects folder

The projects folder is the directory the Add project picker opens in. The user sets it on Settings › Projects. With no projects folder set, the picker opens where the operating system chooses.

## Responsibilities

| Layer | File | Owns |
| --- | --- | --- |
| Host | `src/host/services/settings-store.ts` | Persisting `projectsFolder` in `settings.json` |
| RPC | `src/shared/ipc/rpc.ts`, `src/host/ipc/rpc-handlers.ts` | `GetProjectsFolder`, `SetProjectsFolder`, `ClearProjectsFolder` |
| Preload | `src/shared/ipc/contract.ts`, `src/preload/host-api.ts` | `DiaApi.getProjectsFolder`, `setProjectsFolder`, `clearProjectsFolder`, and the `startIn` argument of `DiaApi.pickDirectory` |
| Main | `src/main/ipc/window-ipc.ts` | Opening the folder picker in the start folder only when that folder exists |
| Renderer kernel | `src/renderer/src/lib/projects-folder-atom.ts`, `src/renderer/src/lib/actions.ts` | `projectsFolderAtom`; `registerProject` opening the picker in the projects folder |
| `dia-threads` | `plugins/dia-threads/projects-settings.tsx` | The Projects folder row on Settings › Projects |

## Data contract

```ts
// src/host/services/settings-store.ts — added to the Settings struct
projectsFolder: Schema.optional(Schema.String)

// SettingsStore service — added members (precedent: setPluginOverride / clearPluginOverride, settings-store.ts:81-82)
readonly getProjectsFolder: () => Effect.Effect<Option.Option<string>>
readonly setProjectsFolder: (folder: string) => Effect.Effect<void>
readonly clearProjectsFolder: () => Effect.Effect<void>
```

`clearProjectsFolder` removes the `projectsFolder` key by destructuring it out of the settings. The persisted field is `Schema.String`, not `NonEmptyString`, because a field that fails to decode makes `read` discard every setting (`settings-store.ts:120-124`); `getProjectsFolder` returns `None` for `""`. The `SettingsStore` class JSDoc gains "the folder the Add project picker opens in".

```ts
// src/shared/ipc/rpc.ts — added to DiaRpcs; PROTOCOL_VERSION 0.0.39 → 0.0.40
Rpc.make('GetProjectsFolder', { success: Schema.NullOr(Schema.String) }),
Rpc.make('SetProjectsFolder', { payload: { folder: Schema.NonEmptyString } }),
Rpc.make('ClearProjectsFolder'),

// src/host/ipc/rpc-handlers.ts
GetProjectsFolder: () => settings.getProjectsFolder().pipe(Effect.map(Option.getOrNull)),
SetProjectsFolder: ({ folder }) => settings.setProjectsFolder(folder),
ClearProjectsFolder: () => settings.clearProjectsFolder(),
```

`GetProjectsFolder` returns `null`, not an `Option`, because an `Option` does not survive the `contextBridge` (`docs/reasoning/2026-10-25-context-bridge-drops-option-and-result.md`).

```ts
// src/shared/ipc/contract.ts — DiaApi
/** Opens the native folder picker, in `startIn` when it is given and names an existing directory, and resolves the chosen path, or `null` when the user cancels. */
pickDirectory(startIn?: string | null): Promise<string | null>
/** Resolves the folder the Add project picker opens in, or `null` when none is set. */
getProjectsFolder(): Promise<string | null>
/** Stores the folder the Add project picker opens in. */
setProjectsFolder(folder: string): Promise<void>
/** Removes the stored projects folder, so the Add project picker opens where the operating system chooses. */
clearProjectsFolder(): Promise<void>

// src/preload/host-api.ts — makeHostApi
pickDirectory: (startIn) => deps.pickDirectory(startIn ?? null),   // replaces () => deps.pickDirectory(null) at :551
getProjectsFolder: () => query((client) => client.GetProjectsFolder()),
setProjectsFolder: (folder) => query((client) => client.SetProjectsFolder({ folder })),
clearProjectsFolder: () => query((client) => client.ClearProjectsFolder()),
```

`pickDirectory` stays a general picker: a start folder is a property of any folder picker, not of Add project. The Plugins page (`src/renderer/src/hooks/use-plugins.ts:71`) keeps calling `pickDirectory()` with no argument. `src/preload/index.ts:75` already forwards `defaultPath` to the main process.

## Behaviour

### Main process: the folder picker's start folder must exist

In `wireChooseDirectory`, `choose` checks `defaultPath` only when `property` is `'openDirectory'`, with `fs.stat(...)` and `Path.resolve`, provided by `NodeFileSystem.layer` and `NodePath.layer`, as `wireRevealPath` does (`window-ipc.ts:80-96`):

| `defaultPath` received by `chooseDirectory` | Dialog `defaultPath` | Log |
| --- | --- | --- |
| not a string | `undefined` | none |
| a string naming an existing directory | that directory as a platform path (`path.resolve`, so `F:/Dev` becomes `F:\Dev` on Windows) | none |
| a string naming nothing, or naming a file | `undefined` | `logWarning('Opened the folder picker at the OS default because its start folder is not a directory', { defaultPath })` |

`chooseFile` passes `defaultPath` through unchanged, because Electron accepts a file path there. The directory is resolved to a platform path because the Windows picker ignores a start folder written with forward slashes and opens at the folder the user last selected (`docs/reasoning/2026-12-06-folder-picker-ignores-forward-slash-start-folder.md`).

### Renderer: `projectsFolderAtom`

```ts
// src/renderer/src/lib/projects-folder-atom.ts
/**
 * The folder the Add project picker opens in, or `null` when none is set. Reads `null` until the
 * stored value loads. Set a path to store it, or `null` to clear it. Read with
 * `useAtomValue(projectsFolderAtom)`, set with `useAtomSet(projectsFolderAtom)`.
 */
export const projectsFolderAtom: Atom.Writable<string | null, string | null>
```

Same shape as `sendModeAtom` (`src/renderer/src/lib/send-mode-atom.ts`): a kept-alive stored atom that loads `window.dia.getProjectsFolder()`, and a chosen atom that holds the user's last choice in this window. Reading returns the chosen value, otherwise the stored value, otherwise `null`. Writing a path sets the chosen value and calls `window.dia.setProjectsFolder`; writing `null` sets the chosen value and calls `window.dia.clearProjectsFolder`. The chosen atom holds `Option<string | null>`, so a Clear (`Option.some(null)`) is distinct from no choice (`Option.none()`).

Exported from `src/renderer/src/plugin-api.ts` beside `sendModeAtom`, so `dia-threads` imports it from `@dia/renderer-plugin`. The atom is the Settings row's state. `registerProject` always reads the start folder from the Host. Choose… passes the atom's current value, which is the value last written through the same atom.

### Renderer: `registerProject`

```ts
export const registerProject = (): Promise<RegisterProjectRefusal | null | undefined> =>
  window.dia
    .getProjectsFolder()
    .then((projectsFolder) => {
      log('Opening the Add project picker', { projectsFolder })
      return window.dia.pickDirectory(projectsFolder)
    })
    .then((directory) => { /* unchanged */ })
```

Its JSDoc becomes "Opens the directory picker in the projects folder, when one is set, and registers the chosen directory as a project. …". `registerProject` reads the setting from the Host on each call, so the first Add project after launch uses the stored folder even when `projectsFolderAtom` has not loaded. All three Add project buttons (`threads-sidebar.tsx:510`, `projects-settings.tsx:41`, `new-thread-page.tsx:185`) call `registerProject`, so none of them changes.

### `dia-threads`: Projects folder row

At the top of the list view of `ProjectsSettings` (the view shown when `requestedSection` names no project), above the Projects heading, in both the empty and the populated state of the list. A single project's page (`ProjectPage`, filled from `ProjectSettingsSlot`) does not show it, because the projects folder applies to adding any project, not to one project:

```
Projects folder                                    (section heading)
Add project opens the folder picker here.         (text-xs, muted)
F:\Dev                                             [Choose…] [Clear]
(path: font-mono text-xs; "Not set" in sans text-sm, muted, when null)
```

- Choose… calls `window.dia.pickDirectory(projectsFolder)` and, on a chosen path, sets `projectsFolderAtom` to it. Cancel changes nothing.
- Clear sets `projectsFolderAtom` to `null`. It is disabled when no folder is set.
- Built from the `Button` and typography conventions already used in `projects-settings.tsx`. Implementation invokes the renderer UI skills `src/renderer/CLAUDE.md` requires.

## Logging

| Where | Event | Level |
| --- | --- | --- |
| `SettingsStore.setProjectsFolder` / `clearProjectsFolder` | stored, with `folder`; cleared | `logInfo` |
| main `choose` | start folder not a directory | `logWarning` |
| `projectsFolderAtom` | loaded, with `folder` | `logDebug` |
| `registerProject` | opening the picker, with `projectsFolder` | `log` in `actions.ts` (debug level) |

## Tests

| Criterion | Test |
| --- | --- |
| 1 unset → no start folder | new `src/renderer/src/lib/register-project.test.ts`: `getProjectsFolder` resolves `null` → `pickDirectory` called with `null` |
| 2 Choose… stores and shows | `plugins/dia-threads/projects-settings.test.tsx`: Choose… with picker resolving `'F:/Dev'` → `setProjectsFolder('F:/Dev')`, row shows `F:/Dev` |
| 3 set → Add project opens there | `register-project.test.ts`: `getProjectsFolder` resolves `'F:/Dev'` → `pickDirectory('F:/Dev')` |
| 4 Clear | `projects-settings.test.tsx`: Clear → `clearProjectsFolder()`, row shows "Not set" |
| 5 deleted folder | `src/main/ipc/window-ipc.test.ts`: extend the `electron` mock with `dialog.showOpenDialog` recording its options, and call `wireChooseDirectory({} as BrowserWindow)` in `beforeEach` after clearing `electron.handlers`. An existing tmpdir passes through; a missing path and a file path give `defaultPath: undefined`; `chooseFile` with a file path passes it through |
| 6 survives restart | `settings-store.test.ts`: set, rebuild with `makeTestSetup(stored())`, get returns the folder; clear leaves `stored()` without the `projectsFolder` key; a stored `""` reads as `None` and leaves the other settings readable |
| RPC wiring | `rpc-handlers.test.ts`: Set then Get returns the folder; Get with nothing stored returns `null`; Clear then Get returns `null` |
| Preload | `host-api.test.ts`: `pickDirectory('F:/Dev')` passes `'F:/Dev'` to `deps.pickDirectory`; `pickDirectory()` passes `null`; the three new methods call their RPCs |

Fakes that must gain the new members for `pnpm typecheck` and the renderer tests: `src/host/ipc/host-server.test.ts`, `src/host/ipc/rpc-handlers.test.ts`, `src/host/plugins/host-plugins.test.ts`, `src/host/plugins/plugin-sources.test.ts`, and the `window.dia` stubs in `plugins/dia-threads/projects-settings.test.tsx`, `plugins/dia-settings/settings-dialog.test.tsx`, `plugins/dia-settings/plugin-settings.test.tsx`.

## Refinement Record

| Round | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| 1 | Preload change at `host-api.ts:551` unstated | major | applied |
| 1 | Existence check would reject a file `defaultPath` for `chooseFile` | major | applied: check only for `openDirectory` |
| 1 | RPC handlers and test fakes that must gain the new members unlisted | major | applied |
| 1 | `actions` test file does not exist; `dialog` is fakeable in `window-ipc.test.ts` | major | applied |
| 1 | `setProjectsFolder(null)` is a flag parameter; precedent is Set/Clear | minor | applied |
| 1 | `projectsFolderAtom` and `SettingsStore` JSDoc missing | minor | applied |
| 1 | Two read paths: state that the atom is display-only | minor | applied |
| 1 | Temporal wording "as it does before this change" | minor | applied |
| 1 | Logging row names | minor | applied |
| 1 | UI skills and conventions for the row | minor | applied |
| 1 | Preload test cases for no-argument `pickDirectory` and new methods | minor | applied |
| 2 | Atom "display only" contradicts Choose… using the atom's value | minor | applied |
| 2 | `NonEmptyString` in the persisted struct discards all settings on `""` | minor | applied: `Schema.String` persisted, `NonEmptyString` on the Set payload |
| 2 | `window-ipc` test must call `wireChooseDirectory`; `choose` needs `NodeFileSystem.layer` | minor | applied |
| 2 | `'F:\Dev'` in TypeScript is `F:Dev` | minor | applied: tests use `'F:/Dev'` |
| 2 | Settings-store test fake has no directory; use `makeTestSetup(stored())` | minor | applied |
| 2 | `registerProject` JSDoc change unlisted | minor | applied |

Rounds stopped after round 2: no blocker or major finding was raised. No finding was rejected or escalated.
