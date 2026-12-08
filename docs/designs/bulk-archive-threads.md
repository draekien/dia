# Bulk archive threads

## Purpose

Let the user archive many threads of one project in one action, after one confirmation, without a Host change. A project that imported 100+ sessions (see `docs/designs/project-session-import.md`) otherwise needs 100+ single archives.

## Scope

Renderer only, in `plugins/dia-threads`. The Host's `PaneWorkspace.archiveTab` (one tab per call) is reused unchanged; no RPC, `PROTOCOL_VERSION` or `PLUGIN_API_VERSION` change. `retireTab` holds the workspace mutation lock only inside `markRetiring` and its final `mutate`; it does not hold it during worktree removal. The renderer chains the calls of every bulk archive, including a later bulk archive's, so bulk removals never run in parallel with each other; a single archive or delete still runs at once.

Out of scope:

- bulk delete and bulk unarchive;
- selection across projects;
- selection of Meta-group or plugin-owned rows;
- keyboard selection (Space, Shift+Arrow). Space already activates the row button, which shows the thread. A keyboard user archives many threads with the project menu's `Archive all N threads…`, which the keyboard reaches through the context-menu key. The cost is that a keyboard user cannot archive an arbitrary subset.

## User journey

1. In the sidebar, modifier-click a thread row (`event.metaKey` on macOS, `event.ctrlKey` elsewhere; Ctrl-click on macOS opens the context menu) of a project group: the row toggles in the selection, becomes the anchor, and the visible thread does not change.
2. Shift-click another row of the same project: every row between the anchor and that row, in the order the group shows them, becomes the selection; the anchor stays where it was, so a second Shift-click re-ranges from the same row. A Shift-click in another project, or with no anchor among the shown rows, selects only the clicked row and makes it the anchor.
3. A plain click on a row clears the selection, sets the anchor to that row, and shows the thread, as today. `Escape` in the thread list clears the selection, except while a project is being dragged.
4. Right-click a row in the selection while 2 or more rows are selected: the menu holds only `Archive N threads…`. Show, Rename, the `ThreadRowMenuSlot` entries, `Archive` and `Delete…` are left out, because they act on one row. Right-clicking a row outside the selection opens the normal row menu and leaves the selection unchanged.
5. Right-click a project header: the menu adds `Select all threads`, which selects every row the group shows that is not being retired. It is disabled when the group renders no rows (collapsed in its effective state, or `group.rows` empty; the menu cannot open while a project is dragged). The menu also adds `Archive all N threads…` when the project has 2 or more open threads that are not being retired. N counts those threads at the moment the menu opens; the sidebar re-resolves the targets while the dialog is open.
6. Either `…` item opens the summary dialog:
   - Title and button: `Archive 1 thread` / `Archive N threads` (title ends in `?`).
   - With K of the targets having a worktree (K > 0): `dia stops these threads and deletes the worktrees of K of them, with any uncommitted changes:` and the list of worktree paths, which scrolls past 8 lines. When every target has one, the sentence reads `dia stops these threads and deletes their worktrees, with any uncommitted changes in them:`. With K = 0: `dia stops these threads.`
   - Then: `The threads move to the Archived list, where their transcripts stay readable. Their branches and Claude Code transcripts stay on disk.`
   - While filters narrow the sidebar and `Archive all` was chosen: `This includes M threads hidden by your filters.`
   - Buttons `Cancel` and the archive button.
7. Confirm closes the dialog. Each target row immediately shows `Archiving…`, is muted, and cannot be opened, selected or retired (the existing single-retirement state). Confirm also clears the selection through the dialog's `onConfirmed`, so a target that fails and stops retiring is not selected again. Threads are archived one after another; a failure does not stop later targets.
8. When every archive has finished:
   - All succeeded: no toast (as single archive).
   - One failed: the existing single-failure toast, unchanged.
   - More than one failed: one error toast `Could not archive N threads`, a one-line description `<name>: <reason>` for the first 5 failed threads, joined by `; `, then `; and K more` when K > 0 (each reason cut to its first line; `ToastDescription` applies no `white-space` rule, so new lines would collapse), and a `Try again` action that archives only the failed threads.

## Selection rules

- `ThreadsSidebar` holds `{ projectId, paneIds: ReadonlyArray<PaneId>, anchor: PaneId | null } | null`. One project at a time: a Ctrl-click or Shift-click in another project replaces the selection with that row.
- The selection is cleared when `filters` or `iconMode` changes, or when its own project's group collapses.
- At render the selection is intersected with the group's shown rows. An anchor not among those rows counts as no anchor. A modifier click on a row being retired does nothing, and a Shift-click range and `Select all threads` skip rows being retired (`ThreadsSidebar` filters with `retirementOf`; `selectionRange` stays pure), so a retiring row cannot enter the selection.
- `ThreadRow` takes `inSelection: boolean` and sets `data-in-selection`. It styles it through `className` with a background and ring that differ from the visible thread's `data-[active=true]` style; the exact tokens are checked against DESIGN.md with `impeccable` at build, and the thread-row section of `.impeccable/design-full.md` gains the selection rule. `selected` keeps its current meaning, the visible thread.
- A row in the selection appends `, selected` to its accessible name and tooltip text.
- `ThreadRow` takes an optional `onSelectClick(modifier: 'toggle' | 'range')`. `ProjectGroup` passes it; `MetaGroup` does not, so Meta rows keep today's click behaviour. A modifier click without `onSelectClick` behaves as a plain click.

## Module: `overview.ts`

```ts
/**
 * The pane ids from `anchor` to `target` inclusive, in the order of `rows`. When `anchor` is null
 * or not in `rows`, returns `[target]`.
 */
export const selectionRange: (rows: ReadonlyArray<OverviewRow>, anchor: PaneId | null, target: PaneId) => ReadonlyArray<PaneId>
```

## Module: `background-retirement.ts`

```ts
/**
 * Archives every thread in `targets`, one after another, without waiting. While it runs,
 * `useRetirement` returns `'archive'` for every target pane that was not already being retired;
 * a target already being retired is skipped. A failure does not stop later targets. When all have
 * finished, reports failures as one toast (see the user journey, step 8). Call it only after the
 * user has confirmed.
 */
export const archiveAllInBackground: (targets: NonEmptyReadonlyArray<RetirementTarget>) => void
```

- Extract `runRetirement(target, retirement): Promise<string | null>`: it closes an earlier failure toast for the pane, calls the Host, calls `finish`, and resolves the reason or `null`. `retireInBackground` marks one pane and adds `reportFailure`. `archiveAllInBackground` marks every pane first, so every row shows `Archiving…` at once, then chains `runRetirement` calls and reports once.
- The bulk failure toast id is stored in `failureToasts` under every failed pane. Retiring any of those panes again closes it. `onClose` removes the id from every pane that still maps to it.
- `Try again` builds its targets with `Arr.isReadonlyArrayNonEmpty` and calls `archiveAllInBackground`.

## Module: `bulk-archive-dialog.tsx`

```ts
/**
 * Confirms archiving `tabs`, a non-empty set of open, unowned tabs of one project, and lists the
 * worktrees that will be deleted. `hidden` counts the targets the sidebar's filters hide. Confirm
 * starts `archiveAllInBackground`, then calls `onConfirmed` and `onClose`.
 */
export function BulkArchiveDialog(props: {
  tabs: NonEmptyReadonlyArray<Tab>
  hidden: number
  onConfirmed: () => void
  onClose: () => void
  returnFocus?: HTMLElement | null
})
```

`ThreadsSidebar` stores the target pane ids when it opens the dialog and resolves them to tabs at each render with `tabOf`, dropping any tab that is gone, archived or being retired. When none remain, it unmounts the dialog.

`Archive all` targets come from `workspace`, not `OverviewGroup.rows`: the project's tabs with `owner === undefined && !archived`, minus panes being retired.

## Logging

`Effect.logInfo('Archiving threads in the background', { count })`, `Effect.logInfo('Archived threads', { archived, failed })`, and `Effect.logWarning` per failure (the existing `reportFailure` pattern).

## Tests

- `overview.test.ts`: `selectionRange` forward, backward, anchor equal to target, null anchor, anchor not in rows.
- `background-retirement.test.tsx`: every target shows `archive` at once; archives run in order, one at a time; a failure does not stop later targets; a target already retiring is skipped; one failure uses the single toast; several failures make one one-line toast listing at most 5 and `and K more`, each reason cut to its first line; `Try again` archives only the failed ones; the bulk toast closes when one of its panes is retired again; no toast on full success.
- `bulk-archive-dialog.test.tsx`: singular and plural title and button; the all, some and no worktree sentences with the path list; the hidden-by-filters sentence; confirm calls `archiveTab` for each tab.
- `threads-sidebar.test.tsx`:
  - Ctrl-click toggles without changing the visible tab;
  - Shift-click selects the range within a project, and selects one row in another project or when the anchor left the list;
  - plain click clears; `Escape` clears;
  - the selection clears on a filter change and on collapsing the selected project's group, not another group;
  - confirming clears the selection, and a failed target does not return to it;
  - right-click outside the selection keeps the normal menu;
  - `, selected` in the accessible name;
  - a Shift-click range across a retiring row leaves it out;
  - the row menu holds only `Archive 2 threads…` on a row in a selection of 2;
  - project menu `Select all threads` (disabled when collapsed) and `Archive all N threads…` (absent with fewer than 2 threads);
  - Meta rows ignore Ctrl-click.

## Refinement Record

| Round | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| 1 | No "selected" style exists in `SidebarMenuButton`; a selection styled as active hides the visible thread | blocker | Applied: `inSelection` with its own style, checked with impeccable |
| 1 | `selected` already means the visible thread | major | Applied: new prop is `inSelection` |
| 1 | Selection not announced; selection is mouse-only | major | Applied `, selected` in the name. Space-to-toggle rejected: Space activates the row button; keyboard selection listed under Out of scope with its cost |
| 1 | Stale ids re-select after a filter is cleared | major | Applied: clear on filter or `iconMode` change |
| 1 | `onConfirmed` redundant | major | Applied, then reversed in round 2 (the sidebar does not re-render on retirement) |
| 1 | `Archive 1 threads?`; 2+ not enforced | major | Applied: singular wording; `Archive all` needs 2+ |
| 1 | `Archive all` acts on hidden threads | major | Applied: count in item; hidden-by-filters sentence |
| 1 | `Select all` in a collapsed group; `Archive all` must read the workspace | major | Applied |
| 1 | Show/Rename/slot entries with 2+ selected | major | Applied: menu holds only `Archive N threads…` |
| 1 | Bulk toast not tracked per pane; unbounded description | major | Applied: id stored per failed pane; first 5 then `and K more` |
| 1 | Failure policy; shared step; range helper; tests; wording for some worktrees | minor | Applied |
| 2 | Lock claim false: removal runs outside `mutationLock` | major | Applied: the renderer chain is what serialises |
| 2 | Selection does not empty on its own | major | Applied: `onConfirmed` clears it |
| 2 | Toast description collapses newlines | major | Applied differently: one-line description joined by `; ` (no ReactNode needed) |
| 2 | metaKey on macOS; clear only on own group collapse; Select all effective state; N at menu open; right-click outside selection; `.impeccable` update; reason first line; tests | minor | Applied |
| 3 | Shift range and Select all could add a retiring row | major | Applied at selection time, not at render |
| 3 | Shift-click anchor; lock wording; drag note | minor | Applied |

Escalated: none.
