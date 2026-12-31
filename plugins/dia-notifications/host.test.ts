import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import {
  NoActivity,
  RunSummariesKey,
  RunSummary,
  StatusFailed,
  StatusIdle,
  StatusNeedsInput
} from '@dia-plugin/dia-run-events/summaries'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import type { PluginNotification } from '@shared/domain/notification'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, Option, PubSub, Queue, Ref, Stream, SubscriptionRef } from 'effect'
import setup from './host'

const BACKGROUND = '00000000-0000-4000-8000-000000000001'
const VISIBLE = '00000000-0000-4000-8000-000000000002'

const tab = (paneId: string, name: string) => ({
  name: AgentName.make(name),
  config: {
    paneId,
    cwd: '/repo',
    model: 'm',
    backend: 'dia-claude-code',
    thinkingLevel: 'adaptive' as const,
    permissionMode: 'default' as const
  },
  archived: false
})

const WORKSPACE: Workspace = {
  projects: [
    {
      project: {
        projectId: ProjectId.make('00000000-0000-4000-8000-0000000000aa'),
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'dia',
        isGitRepo: true
      },
      tabs: [tab(BACKGROUND, 'brave-otter'), tab(VISIBLE, 'calm-heron')]
    }
  ],
  visibleTab: VISIBLE
}

const summary = (paneId: string, status: RunSummary['status']) =>
  RunSummary.make({ paneId, status, activity: NoActivity.make({}) })

const summariesOf = (...summaries: ReadonlyArray<RunSummary>) =>
  new Map(summaries.map((one) => [one.paneId, one] as const))

const NOTIFICATIONS = 'dia-notifications'
const RUN_EVENTS = 'dia-run-events'
const WORKSPACE_PLUGIN = 'dia-workspace'

const manifestOf = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const settle = Effect.gen(function* () {
  for (let i = 0; i < 100; i++) yield* Effect.yieldNow
})

const harness = Effect.fnUntraced(function* (
  attendedAtStart: boolean,
  initial: ReadonlyMap<string, RunSummary> = new Map()
) {
  const attended = yield* SubscriptionRef.make(attendedAtStart)
  const notified = yield* Queue.unbounded<PluginNotification>()
  const starting = yield* Ref.make(initial)
  const current = yield* Ref.make(yield* SubscriptionRef.make(initial))
  const runEvents: PluginSetup<HostPluginContext> = (ctx) =>
    Effect.gen(function* () {
      const summaries = yield* SubscriptionRef.make(yield* Ref.get(starting))
      yield* Ref.set(current, summaries)
      yield* ctx.provide(RunSummariesKey, { changes: SubscriptionRef.changes(summaries) })
    })
  const clicks = yield* PubSub.unbounded<string>()
  const selected = yield* Queue.unbounded<string>()
  const workspace: PluginSetup<HostPluginContext> = (ctx) =>
    ctx.provide(WorkspaceKey, {
      changes: Stream.make(WORKSPACE),
      renameTab: () => Effect.die('not called'),
      selectTab: (paneId) => Effect.asVoid(Queue.offer(selected, paneId))
    })
  const setups: Record<string, PluginSetup<HostPluginContext>> = {
    [NOTIFICATIONS]: setup,
    [RUN_EVENTS]: runEvents,
    [WORKSPACE_PLUGIN]: workspace
  }
  const registry = yield* makePluginRegistry<HostPluginContext>({
    catalog: {
      names: () => Effect.succeed(Object.keys(setups)),
      resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
    },
    loader: {
      peek: (name) => Effect.succeed(manifestOf(name)),
      load: (name, _root, use) =>
        use({
          manifest: manifestOf(name),
          resolveSetup: Effect.succeed(Option.fromNullishOr(setups[name])),
          importers: []
        })
    },
    extend: (services) =>
      Effect.succeed({
        ...services,
        window: {
          notificationClicked: Stream.fromPubSub(clicks),
          attended: SubscriptionRef.changes(attended),
          notify: (notification: PluginNotification) => Queue.offer(notified, notification)
        }
      } as unknown as HostPluginContext)
  })
  yield* registry.load(NOTIFICATIONS)
  yield* registry.load(RUN_EVENTS)
  yield* registry.load(WORKSPACE_PLUGIN)
  yield* settle

  const publish = (...summaries: ReadonlyArray<RunSummary>) =>
    Effect.flatMap(Ref.get(current), (ref) =>
      SubscriptionRef.set(ref, summariesOf(...summaries))
    ).pipe(Effect.andThen(settle))
  const reloadRunEvents = (next: ReadonlyMap<string, RunSummary>) =>
    Ref.set(starting, next).pipe(Effect.andThen(registry.load(RUN_EVENTS)), Effect.andThen(settle))
  const bodies = Effect.map(Queue.clear(notified), (shown) =>
    shown.map((notification) => `${notification.id}: ${notification.body}`)
  )

  const click = (paneId: string) => PubSub.publish(clicks, paneId).pipe(Effect.andThen(settle))

  return { publish, reloadRunEvents, notified, bodies, click, selected }
})

const needsInput = StatusNeedsInput.make({ reason: 'Allow Bash npm test?' })
const failed = StatusFailed.make({ reason: 'boom' })

describe('notifications plugin', () => {
  it.effect('shows one notification per status change, through ctx.window.notify', () =>
    Effect.gen(function* () {
      const { publish, notified, bodies } = yield* harness(true)

      yield* publish(summary(BACKGROUND, needsInput))
      const first = yield* Queue.take(notified)
      yield* publish(summary(BACKGROUND, needsInput), summary(VISIBLE, StatusIdle.make({})))
      yield* publish(summary(BACKGROUND, failed))

      assert.deepStrictEqual(first, {
        id: BACKGROUND,
        title: 'brave-otter in dia',
        body: 'Needs input: Allow Bash npm test?'
      })
      assert.deepStrictEqual(yield* bodies, [`${BACKGROUND}: Failed: boom`])
    }).pipe(Effect.scoped)
  )

  it.effect('selects the tab of a clicked notification', () =>
    Effect.gen(function* () {
      const { click, selected } = yield* harness(true)

      yield* click(BACKGROUND)

      assert.deepStrictEqual(yield* Queue.clear(selected), [BACKGROUND])
    }).pipe(Effect.scoped)
  )

  it.effect('notifies for the visible agent while the window is not attended', () =>
    Effect.gen(function* () {
      const { publish, bodies } = yield* harness(false)

      yield* publish(summary(VISIBLE, failed))

      assert.deepStrictEqual(yield* bodies, [`${VISIBLE}: Failed: boom`])
    }).pipe(Effect.scoped)
  )

  it.effect('shows nothing for a status that was there when it subscribed', () =>
    Effect.gen(function* () {
      const { publish, bodies } = yield* harness(true, summariesOf(summary(BACKGROUND, needsInput)))

      yield* publish(summary(BACKGROUND, needsInput), summary(VISIBLE, StatusIdle.make({})))
      const atStart = yield* bodies
      yield* publish(summary(BACKGROUND, failed))

      assert.deepStrictEqual(atStart, [])
      assert.deepStrictEqual(yield* bodies, [`${BACKGROUND}: Failed: boom`])
    }).pipe(Effect.scoped)
  )

  it.effect('shows nothing again for a status that is there when dia-run-events reloads', () =>
    Effect.gen(function* () {
      const { publish, reloadRunEvents, bodies } = yield* harness(true)
      yield* publish(summary(BACKGROUND, needsInput))
      yield* bodies

      yield* reloadRunEvents(summariesOf(summary(BACKGROUND, needsInput)))
      const afterReload = yield* bodies
      yield* publish(summary(BACKGROUND, failed))

      assert.deepStrictEqual(afterReload, [])
      assert.deepStrictEqual(yield* bodies, [`${BACKGROUND}: Failed: boom`])
    }).pipe(Effect.scoped)
  )
})
