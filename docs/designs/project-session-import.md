# Project session import

Scope: module (two `PaneWorkspace` operations, their RPCs, preload and renderer actions, and a `dia-threads` dialog). Replaces the "import on add" behaviour of the `project-agent-import` design spec (deleted, in git history) (#96); that design's discovery contract (`AgentBackend.discoverSessions`, `Runs.discoverSessions`, the claude-code `listSessions` call) is unchanged. This change also edits the `project-agent-import` design spec (deleted, in git history) (Name and Purpose, decision 4, "Imported agents archived or active") and `docs/reasoning/2026-11-01-listsessions-has-no-lineage.md` (line 18) so they describe the import as this action. ADR-0046 is unchanged: its decision (keep harness transcripts on removal) stands, and its context records #96 as it was when the decision was made; the action still imports the kept transcripts. Host wiring: `src/host/ipc/rpc-handlers.ts` gains `ListImportableSessions: ({ projectId }) => workspace.listImportableSessions(projectId)` and `ImportSessions: ({ projectId, sessionIds }) => workspace.importSessions(projectId, sessionIds)`; the query lists in the JSDocs of `DiaRpcs` (the sentence beginning "Every command takes a `commandId`"), `makeDiaRpcHandlers` (`rpc-handlers.ts:35`) and `makeHostApi` (`host-api.ts:98`) name both. `importableSessions`' warning "Imported no sessions: the stored session ids could not be read" becomes "Found no importable sessions: …".

## Name and Purpose

Adding a project imports nothing. A registered project offers **Import existing sessions…**, which lists the conversations the loaded agent adapters hold for its directory that no dia agent holds, and turns the ones the user ticks into threads: tabs that have not started (cold) and are not archived.

## User journey

1. Right after **Add project**, when the agent adapters hold sessions for the new directory, a toast reads `Found 3 sessions for this project` with the directory and an **Import…** action. Later, the user right-clicks a project header in the sidebar and chooses **Import existing sessions…** (also in the project's menu on Settings › Projects). The sidebar lists only projects with an open thread (`buildOverview`, `plugins/dia-threads/overview.ts`), so the toast is the entry point for a project just added.
2. A dialog opens with a loading state, then lists each importable session: its title (or `Untitled session`) and when it started, newest first. Each row has a checkbox; a header checkbox selects all or none. With none listed it says `No sessions to import` and shows the directory. (An unreadable store of session ids also lists none; the Host logs a warning.)
3. The user ticks rows. The confirm button reads `Import 3 sessions`, and is disabled with none ticked.
4. On confirm, the dialog closes and the threads appear under the project, oldest started first. The visible thread does not change. A toast reads `Imported N sessions` (`Imported 1 session` for 1, `No sessions imported` for 0) with the count the Host returns. When the project is gone (`null`), the toast and the dialog's list state read `This project is no longer available`.
5. Running the action again lists only the sessions not imported.

## Interface

### PaneWorkspace (`src/host/services/pane-workspace.ts`)

```ts
/**
 * Registers `directory` as project `projectId` at the end of the project order, with no tabs.
 * The visible tab does not change. (Failure contract unchanged.)
 */
readonly registerProject: (projectId, directory) => Effect<void, ProjectAlreadyRegisteredError | DirectoryNotFoundError | StoredProjectUnreadableError>

/**
 * The conversations the loaded agent adapters hold for the directory of project `projectId`
 * that no stored agent holds, newest first. Empty when the stored session ids cannot be read.
 * Fails for an unknown project or one being removed.
 */
readonly listImportableSessions: (projectId: ProjectId) => Effect<ReadonlyArray<ImportableSession>, ProjectNotFoundError>

/**
 * Adds a tab that has not started to project `projectId` for each id in `sessionIds` that is
 * importable at the time of the call (see `listImportableSessions`), oldest first, and returns
 * how many tabs it added. An id no adapter reports, one a stored agent or a tab already holds,
 * and a repeated id add no tab. The visible tab does not change. Fails for an unknown project
 * or one being removed.
 */
readonly importSessions: (projectId: ProjectId, sessionIds: NonEmptyReadonlyArray<SessionId>) => Effect<number, ProjectNotFoundError>
```

### RPCs (`src/shared/ipc/rpc.ts`), queries like `RegisterProject`

```ts
Rpc.make('ListImportableSessions', { payload: { projectId: ProjectId }, success: Schema.Array(ImportableSession), error: ProjectNotFoundError })
Rpc.make('ImportSessions', { payload: { projectId: ProjectId, sessionIds: Schema.NonEmptyArray(SessionId) }, success: Schema.Number, error: ProjectNotFoundError })
```

`PROTOCOL_VERSION` 0.0.41 → 0.0.42. The `DiaRpcs` JSDoc lists both among the queries whose typed errors reach the caller.

### Preload / `DiaApi` (`src/shared/ipc/contract.ts`, `src/preload/host-api.ts`)

```ts
listImportableSessions(projectId: ProjectId): Promise<ReadonlyArray<ImportableSession> | null>                // null: project unknown or being removed
importSessions(projectId: ProjectId, sessionIds: NonEmptyReadonlyArray<SessionId>): Promise<number | null>    // null: project unknown or being removed
```

`listImportableSessions` is retried on a lost connection like `registerProject`. `importSessions` is not: like `removeProject` it rejects when the connection drops, because a retry after an applied first attempt would return 0 for an import that happened; the dialog shows the lost-connection toast. A repeated call still adds no second tab for a session.

### Renderer actions (`src/renderer/src/lib/actions.ts`)

`listImportableSessions` and `importSessions` with the preload signatures, each logging the call. `plugin-api.ts` exports both (the plugin context gains two functions), so `PLUGIN_API_VERSION` goes 0.0.55 → 0.0.56 and every `plugins/*/plugin.json` `api` field changes to match.

### Registration event (`src/renderer/src/lib/actions.ts`, exported through `plugin-api.ts`)

`actions.registerProject` dispatches `PROJECT_REGISTERED_EVENT` (`'dia:project-registered'`) on `window` once the Host registered the project, with `detail: ProjectRegistered` (`{ projectId, directory }`). The three Add project buttons (sidebar, Settings › Projects, New thread page) all call it.

### `dia-threads`

`useImportOffer(onImport)` in `plugins/dia-threads/hooks/use-import-offer.ts`, mounted once by the threads sidebar: on `PROJECT_REGISTERED_EVENT` it calls `listImportableSessions` and, when the list is not empty, shows the toast whose **Import…** action calls `onImport(projectId)`, which opens `ImportSessionsDialog`.


```ts
/**
 * Lists the sessions project `project` can import, lets the user tick them, and imports the
 * ticked ones, reporting the result in a toast. Closes on confirm or cancel through `onClose`.
 */
export function ImportSessionsDialog({ project, onClose, returnFocus }): JSX.Element
```

In `plugins/dia-threads/import-sessions-dialog.tsx`, following `remove-project-dialog.tsx` (same dialog primitive, focus returned to the trigger). Opened by an **Import existing sessions…** item in the first `ContextMenuGroup` of the project header (`project-group.tsx:140`) and the `DropdownMenuGroup` of the Settings › Projects row (`projects-settings.tsx:147`).

## Key Data Structures

```ts
// src/shared/domain/project.ts
/**
 * A conversation an agent harness holds for a project's directory that no dia agent holds, as
 * `listImportableSessions` lists it and `importSessions` names it. `title` is the harness's name
 * for it and may be empty; `startedAt` is when it began, in epoch milliseconds.
 */
export const ImportableSession = Schema.Struct({
  sessionId: SessionId,
  title: Schema.String,
  startedAt: Schema.Number
})
export type ImportableSession = typeof ImportableSession.Type
```

`model` and `backend` of a `DiscoveredSession` stay in the Host: `importSessions` re-discovers and takes them from the adapter, so the renderer only names session ids.

## Internal Decomposition

- `registerProject` (changed) — drops the discovery and `importedTab` step and the `imported` log field; calls `WorkspaceOps.addProject(workspace, project, [])`.
- `importableSessions(directory)` (existing) — discovered minus stored session ids. Unchanged.
- `importedTab(directory, session)` (existing) — builds the cold tab. Unchanged.
- `WorkspaceOps.addTabs(workspace, projectId, tabs)` (new, `src/shared/domain/workspace.ts`) — appends `tabs` to the project in the given order, skipping a tab whose `sessionId` a tab anywhere in `workspace` already holds, or that an earlier tab of `tabs` holds, and keeps `visibleTab`. It returns `workspace` itself, the same reference, when it adds no tab, so `mutate` saves and publishes nothing. Fails with `ProjectNotFoundError` for an unknown project.
- `listImportableSessions` (new) — resolves the project's directory from the workspace (failing `ProjectNotFoundError` when the project is absent or in `removingRef`), maps `importableSessions` to `ImportableSession`s sorted by `startedAt` descending, and logs the directory and listed count at debug.
- `importSessions` (new) — resolves the directory as above, filters freshly discovered importable sessions to the requested ids, sorts them by `startedAt` ascending, builds tabs with `importedTab`, then runs one `mutate` whose `apply` first fails with `ProjectNotFoundError` when `removing` holds `projectId` (as `importTab`'s `removing.has` check does), then calls `WorkspaceOps.addTabs`. The count is the project's tab-count difference, assigned once inside `apply` to a local that is read after `mutate` returns (reading `workspaceRef` before and after could include another mutation). One `WorkspaceChanged` is published. Logs `projectId`, requested and added counts at info.

## Design Rationale

**Opt-in import as a project action** — chosen with the user: a directory with 100+ sessions produced 100+ threads with no prompt. A per-project action can also run after add, so it replaces "remove and add again" as the rescan (#96 decision 4). Repeat runs list only the rest because `importableSessions` subtracts every stored `agent_sessions` id, which `WorkspaceStore.sessionIds` already exposes (`workspace-store.ts:57`).

**Renderer sends ids, Host re-discovers** — the Host owns `model` and `backend` (adapter knowledge, Information Hiding); trusting renderer-supplied ones would let an invalid backend reach `importedTab` (Define Errors Out of Existence). Re-discovery narrows the set at call time; the `sessionId` check inside `addTabs` runs under the mutation lock, so a concurrent import, a second click or a resent query cannot create two tabs for one session. The stored-session subtraction is read before the lock; a session another agent records in between fails at `save` ("belongs to another agent", `workspace-store.ts:392`) and is logged, while the tab stays in memory; `importTab` has the same exposure today.

**`null` for a gone project** — unlike `registerProject`'s refusal object, the only refusal here is "project gone", which carries no reason worth showing beyond one fixed sentence.

**`importSessions` returns the count** — an exception to Command-Query Separation: the Host decides which ids it skips, and the toast must not claim more imports than happened.

**Keyed by `projectId`, not directory** — the renderer knows projects; the Host resolves the directory and the "being removed" state it owns (Law of Demeter).

**Active, cold threads** — as #96: a cold tab starts no process until shown. The user picks what to import, so importing as archived has no purpose.

## Rejected Alternatives

- **Prompt on add** — rejected by the user: no way to import later.
- **Import all with one click** — rejected by the user for the picker.
- **Renderer sends full `DiscoveredSession`s** — see rationale.
- **Loop `importTab`** — one mutation and one `WorkspaceChanged` per tab; 100 tabs would publish 100 workspaces.
- **A typed error for an unreadable session-id store** — widens both RPC error unions for a state the Host already logs; the list is empty, which imports nothing.

## Verification

- `registerProject` on a directory with discoverable sessions adds a project with no tabs (replaces the `importing discovered sessions` block at `pane-workspace.test.ts:638`).
- `listImportableSessions` leaves out stored session ids and orders newest first; fails `ProjectNotFoundError` for an unknown project.
- `importSessions` with 2 of 5 ids adds those 2 cold, unarchived tabs oldest first, keeps `visibleTab`, returns 2; a second call with the same ids adds none and returns 0; a repeated id adds one tab.
- `WorkspaceOps.addTabs` unit tests for the session and order rules, and that adding nothing returns the same workspace.
- `importSessions` that adds no tab publishes no `WorkspaceChanged`.
- The `sessionIds` payload field reaches the handler unchanged (CLAUDE.md RPC rule).
- In the app: the dialog flow of the User journey.

## Refinement Record

**Round 1**

Applied
- *Correctness* (blocker) — the duplicate guard was by pane id, which `importedTab` makes fresh; `addTabs` now skips by `sessionId` inside `mutate`.
- *Project rules* — scope names the `project-agent-import` design spec (deleted, in git history) and reasoning-entry edits, and why no ADR changes.
- *Project rules* — `registerProject` change, its test block and log field are stated.
- *Define Errors Out of Existence* — `sessionIds` is `NonEmptyArray` (precedent `src/shared/domain/model.ts:41`); repeated ids add one tab.
- *Project rules* — JSDoc for `ImportableSession` and `ImportSessionsDialog`; Verification section added.
- *Project rules* — the plugin API bump names its cause.
- *Correctness* — "now exposes" → "already exposes".
- *Correctness* — the unreadable-store case is stated in the journey.
- *Names as Documentation* — `importSessions` JSDoc states the postcondition.
- *Project rules* — dialog pattern and menu placement named.

Rejected (round 1)
- *Command-Query Separation* — `importSessions` returning a count. Rejected: the Host decides which ids it skips, and a count from the tick total would misreport a skip; recorded in the rationale.
- Typed error for an unreadable store — see Rejected Alternatives.

**Round 2**

Applied
- *Correctness* (major) — `mutate` refuses nothing itself; the `apply` callback checks `removing` as `importTab` does.
- *Correctness* (major) — the count comes from inside `apply`, since `mutate` returns `void`.
- *Project rules* (major) — ADR-0046 context amended; its decision is unchanged.
- *Correctness* — `importSessions` sorts oldest first before `addTabs`.
- *Correctness* — `project-group.tsx:140`.
- *Project rules* — `rpc-handlers.ts` handlers and the three query-list JSDocs named.
- *Project rules* — Host logging stated.
- *POLA* — toast and dialog copy for 0, 1 and `null`.
- *Correctness* — the pre-lock read of stored ids is stated.
- *Names as Documentation* — `importableSessions` warning wording.

**Round 3**

Applied
- *Correctness* (major) — `addTabs` returns the same reference when it adds nothing, so a no-op import neither saves nor publishes.
- *Correctness* (major) — `importSessions` is not retried on a lost connection, so a retry cannot report 0 for an applied import.
- *Correctness* — the save-failure consequence is stated.
- *Correctness* — line citations replaced by the quoted sentence.
- *Names as Documentation* — the count is assigned once inside `apply`.
- *Glossary* — Purpose says threads are cold, unarchived tabs.

Escalated
- *Project rules* (major) — amending ADR-0046's context needs a new ADR in this repo's convention. Constraint: the change alters no ADR's decision, and ADR context records the state when it was decided. The user chose at the gate to leave ADR-0046 unchanged and write no ADR.

Rejected
- Reading `workspaceRef` before and after `mutate` for the count — another mutation can land between the reads.

**Implementation**

- The verify run showed that a project with no open thread has no sidebar header, so step 1 of the journey failed for a project just added. The user chose a toast after Add project; the registration event and `useImportOffer` were added.
