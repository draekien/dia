import type { Tab, Workspace } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { AgentName, ProjectId } from '@shared/domain/project'
import type { PaneAgentEvent, PaneAttentionChanged } from '@shared/ipc/contract'
import { Duration, Effect, Exit, Layer, Option, Scope, Stream, SubscriptionRef } from 'effect'
import { TestClock } from 'effect/testing'
import { RunEventStoreTestLayer } from '../../src/host/services/event-hub-test-layer'
import { ActivityStore } from './activity-store'
import { RunWorkspace } from './projection'
import { ACTIVITY_SAVE_DELAY, RunSummariesLive, RunSummariesProjection } from './run-summaries'
import { RunEventStore } from './store'
import {
  type Activity,
  NoActivity,
  type RunSummary,
  StatusFinished,
  StatusIdle,
  Todo,
  ToolUse
} from './summaries'

const PANE_A = 'aaaaaaaa-0000-4000-8000-000000000001'
const PANE_B = 'bbbbbbbb-0000-4000-8000-000000000002'

const tab = (paneId: string): Tab => ({
  name: AgentName.make('heron'),
  config: {
    paneId,
    cwd: '/repo',
    model: 'm',
    backend: 'dia-claude-code',
    thinkingLevel: 'adaptive',
    permissionMode: 'default'
  },
  archived: false
})

const workspaceWith = (paneIds: ReadonlyArray<string>, visible?: string): Workspace => ({
  projects: [
    {
      project: {
        projectId: ProjectId.make('11111111-0000-4000-8000-000000000001'),
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'repo',
        isGitRepo: true
      },
      tabs: paneIds.map(tab)
    }
  ],
  visibleTab: visible ?? null
})

type PaneEvent = PaneAgentEvent | PaneAttentionChanged

interface Saved {
  readonly lines: Readonly<Record<string, Activity>>
  readonly removed: ReadonlyArray<string>
}

const makeSetup = (
  initial: Option.Option<Workspace>,
  saved: ReadonlyArray<readonly [string, Activity]> = []
) => {
  const saves: Array<Saved> = []
  const activityStore = Layer.succeed(ActivityStore, {
    load: Effect.succeed(new Map(saved)),
    save: (lines, removed) =>
      Effect.sync(
        () => void saves.push({ lines: Object.fromEntries(lines), removed: [...removed] })
      )
  })
  const workspace = Layer.effect(RunWorkspace, SubscriptionRef.make(initial))
  const layer = Layer.provideMerge(
    RunSummariesLive,
    Layer.mergeAll(RunEventStoreTestLayer, activityStore, workspace)
  )
  return { saves, layer }
}

const some = (workspace: Workspace) => Option.some(workspace)

const settle = Effect.gen(function* () {
  for (let i = 0; i < 50; i++) yield* Effect.yieldNow
})

const publish = (event: PaneEvent) =>
  Effect.gen(function* () {
    const store = yield* RunEventStore
    yield* store.append(event.paneId, [
      { event: event._tag === 'PaneAgentEvent' ? event.agentEvent : event }
    ])
    yield* settle
  })

const showWorkspace = (next: Workspace) =>
  Effect.gen(function* () {
    yield* SubscriptionRef.set(yield* RunWorkspace, some(next))
    yield* settle
  })

const summaries = Effect.flatMap(RunSummariesProjection, (service) =>
  service.changes.pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow))
)

const summaryOf = (paneId: string) => Effect.map(summaries, (all) => all.get(paneId))

const recordChanges = Effect.gen(function* () {
  const changes: Array<ReadonlyMap<string, RunSummary>> = []
  const service = yield* RunSummariesProjection
  yield* service.changes.pipe(
    Stream.drop(1),
    Stream.runForEach((next) => Effect.sync(() => void changes.push(next))),
    Effect.forkScoped
  )
  yield* settle
  return changes
})

const toolCompleted = (paneId: string, file: string): PaneEvent => ({
  _tag: 'PaneAgentEvent',
  paneId,
  agentEvent: {
    _tag: 'ToolCallCompleted',
    toolCallId: 'c',
    toolName: 'Edit',
    input: { file_path: file },
    output: '',
    isError: false
  }
})

const completed = (paneId: string): PaneEvent => ({
  _tag: 'PaneAttentionChanged',
  paneId,
  attention: { _tag: 'Completed' }
})

const edited = (file: string) => ToolUse.make({ tool: 'Edit', target: file })

describe('RunSummaries', () => {
  it.effect('seeds every tab as idle with its saved activity line', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(some(workspaceWith([PANE_A, PANE_B])), [
        [PANE_A, Todo.make({ text: 'Fixing the bug' })]
      ])

      const all = yield* summaries.pipe(Effect.provide(layer))

      assert.deepStrictEqual(all.get(PANE_A), {
        paneId: PANE_A,
        status: StatusIdle.make({}),
        activity: Todo.make({ text: 'Fixing the bug' })
      })
      assert.deepStrictEqual(all.get(PANE_B), {
        paneId: PANE_B,
        status: StatusIdle.make({}),
        activity: NoActivity.make({})
      })
    })
  )

  it.effect('folds a pane event into the summary and publishes the change', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(some(workspaceWith([PANE_A])))

      const changes = yield* Effect.gen(function* () {
        const changes = yield* recordChanges
        yield* publish(toolCompleted(PANE_A, 'src/app.tsx'))
        return changes
      }).pipe(Effect.scoped, Effect.provide(layer))

      assert.deepStrictEqual(
        changes.map((change) => change.get(PANE_A)?.activity),
        [edited('src/app.tsx')]
      )
    })
  )

  it.effect('marks a tab that is not shown finished when its turn completes', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(some(workspaceWith([PANE_A, PANE_B], PANE_B)))

      const summary = yield* publish(completed(PANE_A)).pipe(
        Effect.andThen(summaryOf(PANE_A)),
        Effect.provide(layer)
      )

      assert.deepStrictEqual(summary?.status, StatusFinished.make({}))
    })
  )

  it.effect('keeps the shown tab idle when its turn completes', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(some(workspaceWith([PANE_A], PANE_A)))

      const summary = yield* publish(completed(PANE_A)).pipe(
        Effect.andThen(summaryOf(PANE_A)),
        Effect.provide(layer)
      )

      assert.deepStrictEqual(summary?.status, StatusIdle.make({}))
    })
  )

  it.effect('turns a finished tab idle once the workspace shows it', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(some(workspaceWith([PANE_A, PANE_B], PANE_B)))

      const summary = yield* Effect.gen(function* () {
        yield* publish(completed(PANE_A))
        yield* showWorkspace(workspaceWith([PANE_A, PANE_B], PANE_A))
        return yield* summaryOf(PANE_A)
      }).pipe(Effect.provide(layer))

      assert.deepStrictEqual(summary?.status, StatusIdle.make({}))
    })
  )

  it.effect('drops the summary and the line of a tab the workspace no longer has', () =>
    Effect.gen(function* () {
      const { layer, saves } = makeSetup(some(workspaceWith([PANE_A, PANE_B], PANE_A)), [
        [PANE_B, edited('b.ts')]
      ])

      const summary = yield* Effect.gen(function* () {
        yield* showWorkspace(workspaceWith([PANE_A], PANE_A))
        yield* TestClock.adjust(ACTIVITY_SAVE_DELAY)
        yield* settle
        return yield* summaryOf(PANE_B)
      }).pipe(Effect.provide(layer))

      assert.isUndefined(summary)
      assert.deepStrictEqual(saves, [{ lines: {}, removed: [PANE_B] }])
    })
  )

  it.effect('keeps the line of a tab that no received workspace has held', () =>
    Effect.gen(function* () {
      const { layer, saves } = makeSetup(Option.none(), [[PANE_B, edited('b.ts')]])

      yield* Effect.gen(function* () {
        yield* publish(toolCompleted(PANE_A, 'a.ts'))
        yield* showWorkspace(workspaceWith([]))
        yield* TestClock.adjust(ACTIVITY_SAVE_DELAY)
        yield* settle
      }).pipe(Effect.provide(layer))

      assert.deepStrictEqual(saves, [{ lines: { [PANE_A]: edited('a.ts') }, removed: [] }])
    })
  )

  it.effect(
    'stores no line for a run without a tab, and drops its summary at the next workspace',
    () =>
      Effect.gen(function* () {
        const { layer, saves } = makeSetup(some(workspaceWith([PANE_A])))
        yield* Effect.gen(function* () {
          yield* publish(toolCompleted(PANE_B, 'b.ts'))
          const before = yield* summaryOf(PANE_B)
          yield* TestClock.adjust(ACTIVITY_SAVE_DELAY)
          yield* settle
          yield* showWorkspace(workspaceWith([PANE_A], PANE_A))
          const after = yield* summaryOf(PANE_B)

          assert.deepStrictEqual([before?.activity, after], [edited('b.ts'), undefined])
        }).pipe(Effect.provide(layer))
        assert.deepStrictEqual(saves, [])
      })
  )

  it.effect('starts a summary from the stored line while there is no workspace', () =>
    Effect.gen(function* () {
      const { layer } = makeSetup(Option.none(), [[PANE_A, Todo.make({ text: 'Fixing' })]])

      const summary = yield* publish(completed(PANE_A)).pipe(
        Effect.andThen(summaryOf(PANE_A)),
        Effect.provide(layer)
      )

      assert.deepStrictEqual(summary, {
        paneId: PANE_A,
        status: StatusFinished.make({}),
        activity: Todo.make({ text: 'Fixing' })
      })
    })
  )

  it.effect('saves activity lines only once the save delay has passed', () =>
    Effect.gen(function* () {
      const { layer, saves } = makeSetup(some(workspaceWith([PANE_A])))

      const [before, after] = yield* Effect.gen(function* () {
        yield* publish(toolCompleted(PANE_A, 'a.ts'))
        yield* TestClock.adjust(Duration.subtract(ACTIVITY_SAVE_DELAY, Duration.millis(1)))
        const before = saves.length
        yield* TestClock.adjust(Duration.millis(1))
        yield* settle
        return [before, saves.length] as const
      }).pipe(Effect.provide(layer))

      assert.strictEqual(before, 0)
      assert.strictEqual(after, 1)
      assert.deepStrictEqual(saves[0], { lines: { [PANE_A]: edited('a.ts') }, removed: [] })
    })
  )

  it.effect('saves pending activity lines when the service shuts down', () =>
    Effect.gen(function* () {
      const { layer, saves } = makeSetup(some(workspaceWith([PANE_A])))
      const scope = yield* Scope.make()
      const context = yield* Layer.buildWithScope(layer, scope)

      yield* publish(toolCompleted(PANE_A, 'a.ts')).pipe(Effect.provideContext(context))
      yield* Scope.close(scope, Exit.void)

      assert.strictEqual(saves.length, 1)
    })
  )
})
