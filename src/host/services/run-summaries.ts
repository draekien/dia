import type { PaneId } from '@shared/domain/pane'
import type { Workspace } from '@shared/domain/project'
import {
  foldSummary,
  idleSummary,
  markShown,
  NoActivity,
  type RunSummary,
  subagentsRunningAfterTurn
} from '@shared/domain/run-summary'
import { type IpcEvent, RunSummaryChanged } from '@shared/ipc/contract'
import type { EventFrame } from '@shared/ipc/rpc'
import { Context, Duration, Effect, Equal, Fiber, Layer, Ref, Stream } from 'effect'
import { EventHub } from './event-hub'
import { PaneWorkspace } from './pane-workspace'
import { type PersistedActivity, PersistenceService } from './persistence'

/** How long after an activity line changes it is written to disk. */
export const ACTIVITY_SAVE_DELAY = Duration.seconds(2)

/**
 * The current {@link RunSummary} of every tab: its overview status and activity line, folded
 * from the Host's pane events. Publishes `RunSummaryChanged` on the {@link EventHub} whenever a
 * summary changes; read all summaries with `getAll` when a client connects. A finished tab that
 * is the visible tab becomes idle at once. Activity lines survive a restart; statuses start idle.
 */
export class RunSummaries extends Context.Service<
  RunSummaries,
  {
    readonly getAll: Effect.Effect<ReadonlyArray<RunSummary>>
  }
>()('RunSummaries') {}

interface State {
  readonly summaries: ReadonlyMap<PaneId, RunSummary>
  readonly visibleTab: PaneId | null
  readonly tabIds: ReadonlySet<PaneId>
}

const tabIdsOf = (workspace: Workspace): ReadonlySet<PaneId> =>
  new Set(workspace.projects.flatMap((entry) => entry.tabs.map((tab) => tab.config.paneId)))

const paneIdOf = (event: IpcEvent): PaneId | undefined =>
  'paneId' in event && typeof event.paneId === 'string' ? event.paneId : undefined

const shownIfVisible = (summary: RunSummary, visibleTab: PaneId | null): RunSummary =>
  visibleTab === summary.paneId ? markShown(summary) : summary

/**
 * Builds the live {@link RunSummaries} layer. It seeds one idle summary per tab with the
 * activity line saved at `<userData>/activity.json`, then follows the {@link EventHub} for the
 * lifetime of the layer's scope, saving tabs' activity lines {@link ACTIVITY_SAVE_DELAY} after they
 * change and once more when the scope closes. It also keeps a summary for each session a plugin
 * attached (ADR-0070), which is never saved; a detached session's summary turns idle at once and
 * is dropped at the next workspace change. Requires {@link EventHub},
 * {@link PersistenceService} and {@link PaneWorkspace}.
 */
export const RunSummariesLive = Layer.effect(
  RunSummaries,
  Effect.gen(function* () {
    const hub = yield* EventHub
    const persistence = yield* PersistenceService
    const workspace = yield* (yield* PaneWorkspace).getWorkspace
    const saved = yield* persistence.loadActivity

    const seeded = new Map<PaneId, RunSummary>()
    for (const paneId of tabIdsOf(workspace)) {
      seeded.set(paneId, idleSummary(paneId, saved[paneId] ?? NoActivity.make({})))
    }
    const stateRef = yield* Ref.make<State>({
      summaries: seeded,
      visibleTab: workspace.visibleTab,
      tabIds: tabIdsOf(workspace)
    })
    const savePending = yield* Ref.make(false)

    const flush = Effect.gen(function* () {
      yield* Ref.set(savePending, false)
      const { summaries, tabIds } = yield* Ref.get(stateRef)
      const activity: PersistedActivity = Object.fromEntries(
        [...summaries.values()]
          .filter((summary) => tabIds.has(summary.paneId))
          .map((summary) => [summary.paneId, summary.activity])
      )
      yield* persistence
        .saveActivity(activity)
        .pipe(Effect.catch((cause) => Effect.logError('Failed to persist activity', { cause })))
    }).pipe(Effect.withSpan('RunSummaries.flush'))

    const scheduleSave = Effect.gen(function* () {
      const alreadyPending = yield* Ref.getAndSet(savePending, true)
      if (alreadyPending) return
      yield* Effect.sleep(ACTIVITY_SAVE_DELAY).pipe(Effect.andThen(flush), Effect.forkScoped)
    })

    const publishChanges = Effect.fn('RunSummaries.publishChanges')(function* (
      before: ReadonlyMap<PaneId, RunSummary>,
      after: ReadonlyMap<PaneId, RunSummary>
    ) {
      let activityChanged = false
      for (const [paneId, summary] of after) {
        const previous = before.get(paneId)
        if (previous !== undefined && Equal.equals(previous, summary)) continue
        const count = subagentsRunningAfterTurn(summary)
        const previousCount =
          previous === undefined ? undefined : subagentsRunningAfterTurn(previous)
        if (previousCount !== count) {
          yield* Effect.logDebug('Running subagents changed', { paneId, count })
        }
        if (previous === undefined || !Equal.equals(previous.activity, summary.activity)) {
          activityChanged = true
        }
        yield* hub.publish(RunSummaryChanged.make({ summary }))
      }
      if (activityChanged || [...before.keys()].some((paneId) => !after.has(paneId))) {
        yield* scheduleSave
      }
    })

    const applyWorkspace = (state: State, next: Workspace): State => {
      const tabIds = tabIdsOf(next)
      const summaries = new Map<PaneId, RunSummary>()
      for (const paneId of tabIds) {
        const summary = state.summaries.get(paneId) ?? idleSummary(paneId, NoActivity.make({}))
        summaries.set(paneId, shownIfVisible(summary, next.visibleTab))
      }
      return { ...state, summaries, visibleTab: next.visibleTab, tabIds }
    }

    const applyPaneEvent = (state: State, paneId: PaneId, event: IpcEvent): State => {
      const current = state.summaries.get(paneId) ?? idleSummary(paneId, NoActivity.make({}))
      const next = shownIfVisible(foldSummary(current, event), state.visibleTab)
      if (next === current && state.summaries.has(paneId)) return state
      return { ...state, summaries: new Map(state.summaries).set(paneId, next) }
    }

    const handle = Effect.fn('RunSummaries.handle')(function* (frame: EventFrame) {
      if (frame._tag === 'ReloadHistory') return
      const event = frame.event
      if (event._tag === 'RunSummaryChanged' || event._tag === 'RunSummariesReplaced') return
      const before = yield* Ref.get(stateRef)
      const paneId = paneIdOf(event)
      const after =
        event._tag === 'WorkspaceChanged'
          ? applyWorkspace(before, event.workspace)
          : paneId === undefined
            ? before
            : applyPaneEvent(before, paneId, event)
      if (after === before) return
      yield* Ref.set(stateRef, after)
      yield* publishChanges(before.summaries, after.summaries)
    })

    const follower = yield* hub
      .subscribe({})
      .pipe(Stream.runForEach(handle), Effect.forkScoped({ startImmediately: true }))
    yield* Effect.addFinalizer(() =>
      Fiber.interrupt(follower).pipe(
        Effect.andThen(Ref.get(savePending)),
        Effect.flatMap((pending) => (pending ? flush : Effect.void))
      )
    )
    yield* Effect.logDebug('Following pane events for agent summaries', { tabs: seeded.size })

    return {
      getAll: Effect.map(Ref.get(stateRef), (state) => [...state.summaries.values()])
    }
  })
)
