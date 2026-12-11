# Worktree folder setting

**Module:** `plugins/dia-worktrees` (host and renderer entries)
**Scope:** one setting inside an existing plugin

## Purpose

The user chooses the folder where `dia-worktrees` creates new git worktrees. Until the user chooses one, new worktrees go to `<dataDir>/trees`, as before this change. Existing worktrees keep the path recorded in the ledger; changing the folder moves nothing.

## Success criteria

1. With no folder saved, `createWorktree` creates `<dataDir>/trees/<slug>`.
2. With `F:/Dev/.worktrees/dia` saved, the next `createWorktree` creates `F:/Dev/.worktrees/dia/<slug>`; a missing folder is created by `git worktree add` (checked 2026-12-12: `git worktree add -b t ../deep/a/b/wt` created `deep/a/b`).
3. Reattach and release of an existing worktree use its recorded `info.path`, whatever folder is saved.
4. The saved folder is read back from `settings.json` after a restart.
5. A `settings.json` written before this change (no `worktreesFolder` key) decodes without a warning, as "no folder saved".
6. Settings › Worktrees shows a "Worktree folder" section above the list: the folder in use, **Choose…** and **Use default**. Use default is disabled while no folder is saved.

## Contract

### `calls.ts`

```ts
/**
 * A folder the user chose for new worktrees: an absolute local path as `isAbsolutePath` defines it,
 * so a UNC path is rejected. Surrounding spaces are rejected, not trimmed.
 */
export const ChosenWorktreesFolder = Schema.String.check(
  Schema.makeFilter((path: string) =>
    isAbsolutePath(path) ? undefined : 'expected an absolute local path'
  ),
  Schema.isTrimmed()
)

/** The folder new worktrees are created in, and whether the user chose it. */
export const WorktreesFolder = Schema.Struct({
  path: Schema.String,
  chosen: Schema.Boolean
})
export type WorktreesFolder = typeof WorktreesFolder.Type

/** Streams the {@link WorktreesFolder} now, then after each change. */
export const FollowWorktreesFolder = Rpc.make('FollowWorktreesFolder', {
  payload: {},
  success: WorktreesFolder,
  stream: true
})

/** Saves `folder` as the folder for new worktrees; null goes back to the default folder. */
export const SetWorktreesFolder = Rpc.make('SetWorktreesFolder', {
  payload: { folder: Schema.NullOr(ChosenWorktreesFolder) }
})
```

`chosen` is sent because the renderer cannot derive it without knowing the default folder.

`WorkspaceSettings` (the `settings.json` schema) gains
`worktreesFolder: Schema.NullOr(ChosenWorktreesFolder).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)))`. The decoded type is `string | null`; the key is optional only in the JSON. `DEFAULT_WORKSPACE_SETTINGS` and every `WorkspaceSettings` literal in `plugins/dia-worktrees/new-thread-settings.test.tsx`, `plugins/dia-worktrees/workspace-defaults.test.ts` and `plugins/dia-chat/new-thread-page.test.tsx:389` add `worktreesFolder: null`. `FollowWorkspaceSettings` subscribers (`new-thread-settings.tsx`, `plugins/dia-chat/hooks/use-workspace-settings.ts`) receive the extra field and ignore it.

The RPCs are plugin RPCs carried by the generic plugin call (`src/shared/ipc/rpc.ts:30`), not members of `DiaRpcs`, so `PROTOCOL_VERSION` does not change.

### `workspace-settings.ts` — `WorkspaceSettingsStore`

```ts
/** The folder new worktrees are created in: the saved folder, else `<dataDir>/trees`. */
readonly worktreesFolder: Effect.Effect<string>
/** The {@link WorktreesFolder} now, then after each change. */
readonly followWorktreesFolder: Stream.Stream<WorktreesFolder>
/**
 * Saves `folder`, a value decoded with `ChosenWorktreesFolder`, or clears it with null; a failed write is logged and nothing
 * changes.
 */
readonly setWorktreesFolder: (folder: string | null) => Effect.Effect<void>
```

`setWorktreesFolder` takes a value already decoded with `ChosenWorktreesFolder`; `update` encodes with `Schema.encodeSync`, so an invalid string would be a defect. Its JSDoc states this precondition.

Derivation, inside `makeWorkspaceSettings`:

```ts
const folderOf = (chosen: string | null) => chosen ?? path.join(dataDir, 'trees')
worktreesFolder = SubscriptionRef.get(ref).pipe(Effect.map((s) => folderOf(s.worktreesFolder)))
followWorktreesFolder = SubscriptionRef.changes(ref).pipe(
  Stream.map((s) => s.worktreesFolder),
  Stream.changes,
  Stream.map((chosen) => WorktreesFolder.make({ path: folderOf(chosen), chosen: chosen !== null }))
)
```

`Stream.changes` (`Stream.ts:16613`) runs on the `string | null` value, so a change to `defaults` or `projects` emits no new `WorktreesFolder`.

The folder is kept in the existing `settings.json` so it shares the store's `update` lock and write; the JSDoc of `WorkspaceSettings`, `WorkspaceSettingsStore` and `makeWorkspaceSettings` changes from "new-thread workspace settings" to "the `dia-worktrees` settings". The names stay; the type name no longer describes only new-thread settings, and a rename is left to a follow-up.

The store already receives `dataDir`, so it alone knows the default folder. Neither the host wiring nor the renderer computes `<dataDir>/trees`.

### `git-ops.ts`

`makeGitOps(worktreesRoot: string, git)` becomes `makeGitOps(worktreesFolder: Effect.Effect<string>, git)`. `findAvailableWorktreeName` reads the folder once per `createWorktree` call and builds every candidate path in that folder. No other operation reads it.

The existing callers `git-ops.test.ts:126`, `git-ops-release.test.ts:30` and `worktree-include.test.ts:41,119` pass `Effect.succeed(<root>)`.

### `host.ts`

- Removes `root = join(ctx.dataDir, 'trees')` and the then-unused `Path` import.
- Passes `settings.worktreesFolder` to `makeGitOps`.
- The `Worktrees service provided` log no longer carries `root`; the folder is read per call.
- Serves `FollowWorktreesFolder` with `settings.followWorktreesFolder` and `SetWorktreesFolder` with `settings.setWorktreesFolder`.

### `settings-page.tsx`

`settings-page.tsx` exports `makeWorktreesFolderAtom(ctx)` (`Atom.make(followHost(ctx, FollowWorktreesFolder, {}))`) and its `WorktreesFolderAtom` type, beside `makeWorktreesAtom`. `WorktreesSettings` gains a `folderAtom: WorktreesFolderAtom` prop; its callers `renderer.ts` and the `renderPage` helper in `settings-page.test.tsx` pass it.

`WorktreesSettings` renders a `WorktreeFolderSection` component above the list, laid out like the Projects page (`plugins/dia-threads/projects-settings.tsx`): the page separates its sections by `gap-8`, and the worktree list and its heading form their own `section` with `gap-4`.

- Heading "Worktree folder", note "New worktrees are created here. Existing worktrees stay where they are."
- The full `path` in monospace. It wraps after a path separator (a `<wbr>` after each `\` or `/`), so a long default path such as `<AppData>\dia\plugins\dia-worktrees\trees` shows its last folders instead of being cut off.
- **Choose…** calls `window.dia.pickDirectory(path)` and, on a non-null result, `SetWorktreesFolder({ folder })`.
- **Use default** calls `SetWorktreesFolder({ folder: null })`; disabled while `chosen` is false. The label names the result, the default folder.
- A picked folder that fails `ChosenWorktreesFolder` (a network share) is not sent; an error toast says "dia cannot create worktrees in a network folder. Choose a folder on a local drive."
- A failed picker logs `Could not open the worktree folder picker` at warning; a failed `SetWorktreesFolder` logs `Could not save the worktree folder` at warning and shows an error toast.
- Before the first value the section shows a `Skeleton`; on failure it shows the error message; on `None` (host entry not loaded) it shows "The worktrees plugin's host entry is not loaded." and no buttons. The list's own states stay independent.

## Logging

- `setWorktreesFolder` is built on the store's `update`, which logs `Changed the workspace settings` with the new settings, including `worktreesFolder`. No extra log.
- `createWorktree`: the existing `Created worktree` log already carries the path.

## Errors

| Case | Behaviour |
| --- | --- |
| Saving `settings.json` fails | logged at error; the folder in use does not change (existing `update`) |
| The saved folder cannot be created or written | `git worktree add` fails; `createWorktree` fails with `WorktreeCreateError`, as for any other add failure |
| The picker is cancelled | `pickDirectory` returns null; nothing is saved |
| An empty or relative folder is passed to `SetWorktreesFolder` | `callHost` throws a defect when it builds the payload (`src/renderer/src/lib/plugin-messages.ts:78`); the host never sees it. The picker does not produce such a value. |
| `settings.json` holds an empty or relative folder | the file is undecodable and falls back to the defaults with a warning (existing `read`) |

## Tests

- `workspace-settings.test.ts`: a file without the key reads as the default folder with no warning; a set folder is read back after reopening; clearing the folder makes the default folder current; a failed write leaves the folder unchanged; a file whose `worktreesFolder` is relative falls back to the defaults with a warning; changing the defaults emits no second `WorktreesFolder`.
- `git-ops.test.ts`: two `createWorktree` calls with a folder Effect that changes between them create each worktree in the folder read at that call; releasing a worktree created before the folder changed removes it from its recorded path.
- `calls.test.ts`: `ChosenWorktreesFolder` accepts `F:\x`, `F:/x` and `/x`, and rejects `''`, `foo`, `F:x`, `\x`, `\\srv\s` and `' /x'`. `isAbsolutePath` (`src/shared/local-image.ts`, exported from `@dia/plugin`) is the one definition of an absolute local path; it rejects a UNC path so dia does not open a network share.
- `settings-page.test.tsx`: the folder section shows a skeleton before the first value and the error message on failure; a failed `SetWorktreesFolder` shows an error toast; Choose… saves the picked folder; cancelling saves nothing; Use default is disabled while `chosen` is false; a network-share pick shows the toast and saves nothing; with the host entry not loaded, neither button renders.

`host.ts` has no test file; its wiring of the two RPCs is checked in the running app (success criteria 2 and 6).

## Not in scope

- Moving existing worktrees to the new folder.
- A per-project folder.
- The `PathsMoved` handling (`onPathsMoved`) — it rewrites ledger paths and does not read the folder.

## Refinement Record

| Round | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| 1 | New `WorkspaceSettings` field breaks existing literals | blocker | applied |
| 1 | Decoding-default API not named | major | applied: `withDecodingDefaultKey` (`Schema.ts:6012`) |
| 1 | `makeGitOps` callers in three test files not listed | blocker | applied |
| 1 | `host.ts` log and `Path` import go stale | major | applied |
| 1 | Log claim contradicts `update` | major | applied |
| 1 | Folder schema accepts empty string (Define Errors Out of Existence) | major | applied, extended to reject relative paths with `isPattern` |
| 1 | `PROTOCOL_VERSION` not addressed | minor | applied, verified against `rpc.ts:30` |
| 1 | No test plan | minor | applied |
| 1 | `setWorktreesFolder` JSDoc does not state the accepted value | minor | applied |
| 1 | `chosen` looks redundant | minor | applied: rationale sentence |
| 2 | `WorktreesSettings` prop change and callers unspecified | major | applied |
| 2 | Folder section's loading, failure and `None` states unspecified | major | applied |
| 2 | Derivation of `followWorktreesFolder` unspecified | minor | applied; `Stream.changes` runs on the primitive folder value |
| 2 | `setWorktreesFolder(string \| null)` wider than the schema | minor | applied as a JSDoc precondition: the check does not brand the type, so a narrower signature is the same `string` |
| 2 | "absolute path" over-claims (`\foo` is drive-relative) | minor | applied: wording names the picker as the producer |
| 2 | `settings.json` documented as new-thread only | minor | applied: JSDoc wording changes, names stay |
| 2 | Tests miss relative-path fallback and release outside the folder | minor | applied |
| 2 | Log message names unstated | minor | applied |
| 3 | `WorkspaceSettings` literal list misses `dia-chat/new-thread-page.test.tsx:389` | major | applied |
| 3 | Error row says the host rejects a bad folder; `callHost` throws first | minor | applied; schema test added |
| 3 | `isNonEmpty` and `Trimmed` redundant with the pattern | minor | applied: `String.check(isPattern, isTrimmed)` |
| 3 | `WorktreeFolder` component vs `WorktreesFolder` schema; type-name mismatch | minor | applied: `WorktreeFolderSection`; follow-up rename noted |
| 3 | Section states and host wiring untested | minor | applied: UI tests added; host wiring verified in app |
| impl | `ChosenWorktreesFolder` re-implemented `isAbsolutePath` with a private regex (`/simplify` reuse and altitude passes) | major | applied: built on `isAbsolutePath`; a UNC path and `\x` are now rejected |
| impl | `impeccable` layout and clarify passes on the rendered page | major | applied: `gap-8` between sections and a `section` around the list; full path wrapped at separators instead of truncated; Reset renamed Use default; the network-folder toast states the reason |
