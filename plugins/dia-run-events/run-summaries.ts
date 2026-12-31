import type { HostPluginContext, PaneEvents, PaneId } from '@dia/plugin'
import {
  Context,
  Duration,
  Effect,
  Equal,
  Layer,
  Option,
  Ref,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import { ActivityStore } from './activity-store'
import { ipcEventOf, RunWorkspace } from './projection'
import { RunEventStore } from './store'
import {
  type Activity,
  foldSummary,
  idleSummary,
  markShown,
  NoActivity,
  type RunSummaries,
  type RunSummary,
  subagentsRunningAfterTurn
} from './summaries'

type Workspace = Stream.Success<HostPluginContext['workspace']>

/** How long after an activity line changes it is written to disk. */
export const ACTIVITY_SAVE_DELAY = Duration.seconds(2)

/** Service tag for the plugin's {@link RunSummaries}. Provide it with {@link RunSummariesLive}. */
export class RunSummariesProjection extends Context.Service<RunSummariesProjection, RunSummaries>()(
  'RunSummariesProjection'
) {}

interface State {
  readonly summaries: ReadonlyMap<PaneId, RunSummary>
  readonly lines: ReadonlyMap<PaneId, Activity>
  readonly visibleTab: PaneId | null
  readonly tabIds: ReadonlySet<PaneId>
  readonly workspaceKnown: boolean
}

interface Unsaved {
  readonly lines: ReadonlyMap<PaneId, Activity>
  readonly removed: ReadonlySet<PaneId>
}

const NOTHING_UNSAVED: Unsaved = { lines: new Map(), removed: new Set() }

const tabIdsOf = (workspace: Workspace): ReadonlySet<PaneId> =>
  new Set(workspace.projects.flatMap((entry) => entry.tabs.map((tab) => tab.config.paneId)))

const shownIfVisible = (summary: RunSummary, visibleTab: PaneId | null): RunSummary =>
  visibleTab === summary.paneId ? markShown(summary) : summary

const startOf = (state: State, paneId: PaneId): RunSummary =>
  state.summaries.get(paneId) ?? idleSummary(paneId, state.lines.get(paneId) ?? NoActivity.make({}))

const applyWorkspace = (state: State, next: Workspace): State => {
  const tabIds = tabIdsOf(next)
  const summaries = new Map<PaneId, RunSummary>()
  const lines = new Map(state.lines)
  for (const paneId of state.tabIds) {
    if (!tabIds.has(paneId)) lines.delete(paneId)
  }
  for (const paneId of tabIds) {
    summaries.set(paneId, shownIfVisible(startOf(state, paneId), next.visibleTab))
  }
  return { summaries, lines, visibleTab: next.visibleTab, tabIds, workspaceKnown: true }
}

const applyPaneEvent = (state: State, event: PaneEvents.IpcEvent & { paneId: PaneId }): State => {
  const current = startOf(state, event.paneId)
  const next = shownIfVisible(foldSummary(current, event), state.visibleTab)
  if (next === current && state.summaries.has(event.paneId)) return state
  return { ...state, summaries: new Map(state.summaries).set(event.paneId, next) }
}

/**
 * The live {@link RunSummaries}. It starts from the stored activity lines and follows the store's
 * committed events and the workspace for the lifetime of the layer's scope, saving changed activity
 * lines {@link ACTIVITY_SAVE_DELAY} after they change and once more when the scope closes. A
 * finished tab that is the visible tab becomes idle at once. Activity lines survive a restart;
 * statuses start idle. While the workspace is `none` it keeps every stored line and summary; it
 * drops a stored line only when a workspace no longer holds a tab an earlier one held. A run
 * without a tab has a summary until the next workspace change, and its line is not stored. Requires
 * `RunEventStore`, `ActivityStore` and `RunWorkspace`.
 */
export const RunSummariesLive = Layer.effect(
  RunSummariesProjection,
  Effect.gen(function* () {
    const store = yield* RunEventStore
    const activityStore = yield* ActivityStore
    const workspaceRef = yield* RunWorkspace
    const stored = yield* activityStore.load

    const stateRef = yield* Ref.make<State>({
      summaries: new Map(),
      lines: stored,
      visibleTab: null,
      tabIds: new Set(),
      workspaceKnown: false
    })
    const published = yield* SubscriptionRef.make<ReadonlyMap<PaneId, RunSummary>>(new Map())
    const unsaved = yield* Ref.make(NOTHING_UNSAVED)
    const savePending = yield* Ref.make(false)
    const lock = yield* Semaphore.make(1)

    const flush = Effect.gen(function* () {
      yield* Ref.set(savePending, false)
      const { lines, removed } = yield* Ref.getAndSet(unsaved, NOTHING_UNSAVED)
      yield* activityStore.save(lines, removed).pipe(
        Effect.catch((cause) =>
          Effect.logError('Failed to persist activity', { cause }).pipe(
            Effect.andThen(
              Ref.update(unsaved, (later) => ({
                lines: new Map([...lines, ...later.lines]),
                removed: new Set([...removed, ...later.removed])
              }))
            )
          )
        )
      )
    }).pipe(Effect.uninterruptible, Effect.withSpan('RunSummaries.flush'))

    const scheduleSave = Effect.gen(function* () {
      const alreadyPending = yield* Ref.getAndSet(savePending, true)
      if (alreadyPending) return
      yield* Effect.sleep(ACTIVITY_SAVE_DELAY).pipe(Effect.andThen(flush), Effect.forkScoped)
    })

    const recordLines = Effect.fn('RunSummaries.recordLines')(function* (
      before: State,
      after: State
    ) {
      const lines = new Map(after.lines)
      const changed = new Map<PaneId, Activity>()
      for (const [paneId, summary] of after.summaries) {
        if (after.workspaceKnown && !after.tabIds.has(paneId)) continue
        const line = lines.get(paneId) ?? NoActivity.make({})
        if (Equal.equals(line, summary.activity)) continue
        lines.set(paneId, summary.activity)
        changed.set(paneId, summary.activity)
      }
      const removed = [...before.tabIds].filter((paneId) => !after.tabIds.has(paneId))
      if (changed.size === 0 && removed.length === 0) return lines
      yield* Ref.update(unsaved, (current) => {
        const nextLines = new Map([...current.lines, ...changed])
        const nextRemoved = new Set(current.removed)
        for (const paneId of changed.keys()) nextRemoved.delete(paneId)
        for (const paneId of removed) {
          nextLines.delete(paneId)
          nextRemoved.add(paneId)
        }
        return { lines: nextLines, removed: nextRemoved }
      })
      yield* scheduleSave
      return lines
    })

    const logSubagents = Effect.fnUntraced(function* (before: State, after: State) {
      for (const [paneId, summary] of after.summaries) {
        const previous = before.summaries.get(paneId)
        const count = subagentsRunningAfterTurn(summary)
        const previousCount =
          previous === undefined ? undefined : subagentsRunningAfterTurn(previous)
        if (previousCount !== count) {
          yield* Effect.logDebug('Running subagents changed', { paneId, count })
        }
      }
    })

    const sameSummaries = (
      left: ReadonlyMap<PaneId, RunSummary>,
      right: ReadonlyMap<PaneId, RunSummary>
    ) =>
      left.size === right.size &&
      [...right].every(([paneId, summary]) => Equal.equals(left.get(paneId), summary))

    const apply = (change: (state: State) => State) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const before = yield* Ref.get(stateRef)
          const after = change(before)
          if (after === before) return
          const lines = yield* recordLines(before, after)
          yield* Ref.set(stateRef, { ...after, lines })
          yield* logSubagents(before, after)
          if (!sameSummaries(before.summaries, after.summaries)) {
            yield* SubscriptionRef.set(published, after.summaries)
          }
        })
      )

    const committed = yield* store.subscribe
    const current = yield* SubscriptionRef.get(workspaceRef)
    if (Option.isSome(current)) {
      yield* apply((state) => applyWorkspace(state, current.value))
    }
    yield* Effect.addFinalizer(() =>
      Effect.flatMap(Ref.get(savePending), (pending) => (pending ? flush : Effect.void))
    )
    yield* SubscriptionRef.changes(workspaceRef).pipe(
      Stream.runForEach((workspace) =>
        Option.isSome(workspace)
          ? apply((state) => applyWorkspace(state, workspace.value))
          : Effect.void
      ),
      Effect.forkScoped({ startImmediately: true })
    )
    yield* committed.pipe(
      Stream.runForEach((event) => {
        const paneEvent = ipcEventOf(event)
        return 'paneId' in paneEvent
          ? apply((state) => applyPaneEvent(state, paneEvent))
          : Effect.void
      }),
      Effect.forkScoped({ startImmediately: true })
    )
    yield* Effect.logDebug('Following run events for agent summaries', { lines: stored.size })

    return { changes: SubscriptionRef.changes(published) }
  })
)
