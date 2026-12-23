# Archive without confirming; explain failures in a dialog

Issue #419. Status: accepted.

## Purpose

`dia-threads` archives a thread as soon as the user picks Archive. When archiving does not fully succeed, a toast reports it, and the toast's **Show details** button opens a dialog with what is left to act on.

## Scope

In: single and bulk archive in `plugins/dia-threads`; the leftover-folder check and process list in `plugins/dia-worktrees` (renderer only).

Out: Delete (keeps confirmation and toast), Remove project, unarchiving a thread whose folder is still on disk, process lookup on macOS and Linux, any host, `DiaRpcs`, `PROTOCOL_VERSION` or `PLUGIN_API_VERSION` change.

## Success criteria

1. Single Archive opens no dialog, with or without a worktree.
2. An archive that leaves the thread unarchived (a reason from `actions.archiveTab`, or a lost connection) shows one toast with **Show details**; the dialog shows the reason; **Try again** runs the archive again; success removes the failure and closes the toast.
3. When the archived thread's worktree row is `Leftover`, the toast's dialog shows the path, the reason and, on Windows, each holding process by name and PID. No `Worktree folder still on disk` toast is shown for that row.
4. **End** then **Confirm** ends a process; dia's own processes have no **End**.
5. **Try again** deletes the leftover files; success removes the failure; a failed delete shows the new reason and looks up processes again.
6. Bulk archive keeps its confirmation; its failures share one toast and one dialog with one section per thread.
7. On macOS and Linux the dialog shows the reason with no process list.

## User journey

| Step | Where | Action | On screen |
| --- | --- | --- | --- |
| 1 | sidebar row menu | **Archive** | row shows `Archiving…` |
| 2 | any screen | read the toast | thread name, what failed, **Show details** |
| 3 | toast | **Show details** | dialog: thread name, folder path, reason, processes with PID |
| 4 | dialog | **End** then **Confirm** (dia retries when the list empties), or close the program and press **Try again** | updated list |
| 5 | dialog | **Try again** | dialog and toast close when nothing is left |
| 6 | dialog | **Close** | the toast, closed while the dialog showed its failure, comes back and reopens the dialog; dismissing the toast forgets the failure, and a leftover folder stays as `Files left` on Settings › Worktrees |

## Toasts

| Failures | Title | Description |
| --- | --- | --- |
| one, not archived | `Could not archive <name>` | first line of the reason |
| one, folder left | `<name>: worktree still on disk` | the leftover's `summary` |
| several | `Could not finish archiving N threads` | the first 5 thread names, then `and K more` |

## Interface

### `dia-threads/slots.ts` (exported contract)

```ts
/** Something an archived thread left on disk that the user can act on. An immutable value: a failed retry returns a new one. */
export interface ArchiveLeftover {
  /** One line for the toast. */
  readonly summary: string
  /** Removes what is left. `None` when nothing is left; otherwise the leftover to show in place of this one. Never fails. */
  readonly retry: Effect.Effect<Option.Option<ArchiveLeftover>>
  /** Draws what is left and what blocks its removal. */
  readonly renderDetails: (props: ArchiveLeftoverProps) => ReactNode
}

/** `retrying` while `retry` runs; `onCleared` when the user removed the cause; `onArmedChange` hands Escape a disarm function. */
export interface ArchiveLeftoverProps {
  readonly retrying: boolean
  readonly onCleared: () => void
  readonly onArmedChange: (disarm: (() => void) | undefined) => void
}

/** Reports what archiving a thread left on disk. */
export interface ArchiveCheck {
  /** Call before archiving a thread with a worktree; run the result once the archive call has ended, saying whether it succeeded. From the first call until a `None` result the provider does not report this folder itself. A `Some` result means dia-threads shows it. Never fails; `None` when the archive failed or the provider cannot tell. */
  readonly watch: (thread: {
    readonly paneId: PaneId
    readonly worktreePath: string
  }) => Effect.Effect<(archived: boolean) => Effect.Effect<Option.Option<ArchiveLeftover>>>
}

/** The registry of {@link ArchiveCheck}s, provided by dia-threads under {@link ArchiveChecksKey}. */
export interface ArchiveChecks {
  /** Registers `check` until the surrounding scope closes. */
  readonly add: (check: ArchiveCheck) => Effect.Effect<void, never, Scope.Scope>
}

export const ArchiveChecksKey: ServiceKey<ArchiveChecks>
```

A provided service, not a `ListSlot`: a list slot is read only through the `useList` React hook, and `background-retirement.ts` runs the check outside React. `dia-threads/renderer.ts` provides it.

### `dia-threads/archive-failures.ts`: what the user still has to act on

Holds the failures by pane (`NotArchived { reason }` or `LeftBehind { leftover }`), the panes the dialog is showing, and the `ArchiveChecks` registry. It knows nothing about toasts or about how a thread is archived.

### `dia-threads/background-retirement.ts`

- `RetirementTarget` gains `worktreePath: string | undefined`.
- Archive: `watch` the registered checks, call `actions.archiveTab`, settle them. A reason records `NotArchived`; a leftover records `LeftBehind`; otherwise the pane's failure and toast are cleared. The pane stays running until the settle ends.
- One toast per report. A retry that fails again keeps the pane's existing toast. A toast closes when none of its panes has a failure, or when its **Show details** opens the dialog, so that it does not cover the dialog's buttons; closing the dialog shows it again. A toast's **Show details** pressed while the dialog is open adds its threads to the dialog. Dismissing it forgets the failures of its panes.
- Bulk archive reports its failures together after the last target.
- `retryArchiveFailures(paneIds)`: marks the panes running before it waits for the bulk lock, then for each: `NotArchived` archives again; `LeftBehind` runs `leftover.retry`. A pane already running is skipped.
- Delete keeps its toast and **Try again** action.

### `dia-threads/archive-failure-dialog.tsx`

An `AlertDialog` mounted once in `ThreadsSidebar`, open while the shown panes still have failures.

| Failures shown | Title |
| --- | --- |
| one, not archived | `Could not archive <name>` |
| one, folder left | `<name> is archived, but its worktree is still on disk` |
| several | `Could not finish archiving N threads` |

One section per failure (with a name heading when several). The body scrolls. **Close** and Escape hide the dialog; **Try again** retries the shown panes and shows loading while any of them is running. A section's `onCleared` retries that pane only. While a section has passed a disarm function, Escape calls it and the dialog stays open.

`retire-thread-dialog.tsx` confirms Delete only.

### `dia-worktrees` (renderer)

- `lock-holders-list.tsx`: the lookup, list, End/Confirm and Look again, moved out of `lock-holders-popover.tsx`. The wrapper owns the armed holder so that it can turn Escape into disarm.
- `archive-check.tsx`: `makeArchiveCheck(ctx)`. `watch` claims the folder in `leftover-toasts.tsx`. The settle takes the first value of `WatchWorktrees`, waiting at most 5 seconds; a `Leftover` row at `worktreePath` gives `Some`; anything else releases the claim and gives `None`. `retry` calls `DeleteLeftover`: success or `LedgerStateChanged` gives `None`; any other failure gives a new leftover with that reason.
- `leftover-toasts.tsx`: the toast of a claimed path is held back, and shows if the claim is released while the row is still `Leftover`. The claim ends when released, or when the row changes from `Leftover` to another state.
- `renderer.ts`: registers the check with `ctx.whenProvided([ArchiveChecksKey], …)`.

## Decisions

- Toast first, then dialog. A failed archive blocks no agent, so it must not take focus (`PRODUCT.md`, "Interrupt only when needed"). The user chose this over a dialog that opens by itself.
- Renderer only. The ledger publishes the `Leftover` row before `release` returns (`ledger.ts` `write` then `publish`), so a subscription opened after `ArchiveTab` resolves sees it.
- `dia-threads` declares the contract and `dia-worktrees` implements it, because `dia-worktrees` already imports `dia-threads/slots`.

## Refinement Record

Round 1 (sonnet): 10 findings, all applied. Round 2 (sonnet): no blocker or major; 2 minor notes applied. The user then replaced the self-opening dialog with a toast that opens it, which also moved the folder claim before the archive call.
