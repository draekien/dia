import {
  Attention,
  type CommittedEvent,
  GitKey,
  type HostPluginContext,
  PaneEvents,
  type PluginSetup,
  type RunEvents,
  RunEventsKey,
  type RunInfo,
  type Runs,
  RunsKey,
  type StoredEvent
} from '@dia/plugin'
import { makeGit } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, FileSystem, Option, Path, PubSub, Queue, Result, Schema, Stream } from 'effect'
import {
  callPlugin,
  servePluginCall,
  subscribePlugin
} from '../../src/host/plugins/plugin-messages'
import {
  BranchVsBase,
  NotARepository,
  RunChanges,
  SinceSessionStart,
  type TurnChanges,
  TurnFinished,
  Uncommitted,
  ViewComparison,
  type ViewFiles,
  ViewUnavailable,
  WorkingTreeChanges,
  WorkingTreeView
} from './calls'
import setup from './host'

const CHECKPOINTS = 'dia-checkpoints'
const FAKES = 'fake-services'
const RUN = 'aaaaaaaa-0000-4000-8000-000000000001'

const runInfo = (cwd: string): RunInfo => ({
  runId: RUN,
  cwd,
  sourceDirectory: cwd,
  model: 'sonnet',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default',
  sessionId: Option.none(),
  status: 'running',
  live: true
})

const fakeRuns = (cwd: string): Runs => {
  const nothing = () => Effect.void
  return {
    open: () => Effect.die('not used'),
    start: () => Effect.die('not used'),
    send: nothing,
    editQueued: nothing,
    removeQueued: nothing,
    sendQueuedNow: nothing,
    answer: nothing,
    requests: Stream.make([]),
    busy: Stream.make([]),
    interrupt: nothing,
    resumeParked: nothing,
    rewind: nothing,
    setThinkingLevel: nothing,
    setPermissionMode: nothing,
    setModel: nothing,
    awaitIdle: nothing,
    isLive: () => Effect.succeed(true),
    close: nothing,
    retire: nothing,
    list: Effect.succeed([runInfo(cwd)]),
    openInTab: nothing,
    changes: Stream.empty,
    discoverSessions: () => Effect.succeed([]),
    defaultSelection: Effect.succeed(Option.none())
  }
}

const fakeRunEvents = (committed: PubSub.PubSub<CommittedEvent>): RunEvents => ({
  append: () => Effect.die('not used'),
  committed: Stream.fromPubSub(committed),
  subscribe: Effect.map(PubSub.subscribe(committed), Stream.fromSubscription),
  readAfter: () => Effect.die('not used'),
  readTagged: () => Effect.die('not used'),
  highestSequence: Effect.succeed(0),
  startSequence: 0,
  record: () => Effect.die('not used'),
  snapshot: () => Effect.die('not used'),
  seed: () => Effect.void,
  release: () => Effect.void
})

const manifestOf = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const decodeChanges = Schema.decodeUnknownSync(RunChanges)

const decodeView = Schema.decodeUnknownSync(WorkingTreeChanges)

const encodeView = Schema.encodeSync(WorkingTreeView)

const startPlugin = Effect.fnUntraced(function* (options: { readonly repository: boolean }) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* makeGit
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkpoints-host-' })
  if (options.repository) {
    yield* Effect.addFinalizer(() => git.stopFsmonitor(directory))
    yield* git.init(directory)
    yield* fs.writeFileString(path.join(directory, 'a.txt'), 'one\n')
    yield* git.commitAll(directory, { message: 'init', author: { name: 'dia', email: 'dia@x' } })
  }

  const committed = yield* PubSub.unbounded<CommittedEvent>()
  let sequence = 0
  const publish = (event: StoredEvent) =>
    PubSub.publish(committed, { runId: RUN, sequence: ++sequence, event })
  const provideFakes: PluginSetup<HostPluginContext> = (ctx) =>
    Effect.gen(function* () {
      yield* ctx.provide(RunsKey, fakeRuns(directory))
      yield* ctx.provide(RunEventsKey, fakeRunEvents(committed))
      yield* ctx.provide(GitKey, git)
    })
  const setups: Record<string, PluginSetup<HostPluginContext>> = {
    [CHECKPOINTS]: setup,
    [FAKES]: provideFakes
  }
  const registry = yield* makePluginRegistry<HostPluginContext>({
    catalog: {
      names: () => Effect.succeed([FAKES, CHECKPOINTS]),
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
    extend: (services) => {
      const served = new Set<string>()
      const serve: HostPluginContext['serve'] = (rpc, handler) =>
        servePluginCall(services, served, rpc, handler)
      return Effect.succeed({ ...services, serve } as unknown as HostPluginContext)
    }
  })
  yield* registry.load(FAKES)
  yield* registry.load(CHECKPOINTS)
  const updates = yield* subscribePlugin(registry, {
    plugin: CHECKPOINTS,
    tag: 'FollowRunChanges',
    payload: { runId: RUN }
  })
  const write = (file: string, content: string) =>
    fs.writeFileString(path.join(directory, file), content)
  const followView = (view: WorkingTreeView, runId = RUN) =>
    subscribePlugin(registry, {
      plugin: CHECKPOINTS,
      tag: 'FollowWorkingTreeView',
      payload: { runId, view: encodeView(view) }
    }).pipe(Effect.map(Stream.map((value) => decodeView(value))))
  const fileDiff = (comparison: unknown, path: string) =>
    callPlugin(registry, {
      plugin: CHECKPOINTS,
      tag: 'GetFileDiff',
      payload: { runId: RUN, comparison, path },
      call: { id: `diff-${path}`, resent: false }
    })
  return { updates, publish, write, followView, fileDiff }
})

describe('dia-checkpoints host entry', { timeout: 30_000 }, () => {
  it.live('lists the files a run changed in a turn its events started and ended', () =>
    Effect.gen(function* () {
      const { updates, publish, write } = yield* startPlugin({ repository: true })
      const seen = yield* Queue.unbounded<ReadonlyArray<TurnChanges>>()
      yield* updates.pipe(
        Stream.map((value) => decodeChanges(value)),
        Stream.filter((changes) => changes._tag === 'RunTurns'),
        Stream.runForEach((changes) => Queue.offer(seen, changes.turns)),
        Effect.forkScoped({ startImmediately: true })
      )
      const firstWith = (tag: TurnChanges['_tag']) =>
        Queue.take(seen).pipe(
          Effect.repeat({ until: (turns) => turns.some((turn) => turn._tag === tag) })
        )

      yield* publish(
        PaneEvents.PaneUserMessagesSent.make({
          paneId: RUN,
          messages: [{ id: 'm1', text: 'Edit a' }]
        })
      )
      yield* firstWith('TurnOpen')
      yield* write('a.txt', 'one\ntwo\n')
      yield* publish(
        PaneEvents.PaneAttentionChanged.make({ paneId: RUN, attention: Attention.Idle.make({}) })
      )
      yield* publish(
        PaneEvents.PaneAttentionChanged.make({
          paneId: RUN,
          attention: Attention.Completed.make({})
        })
      )

      assert.deepStrictEqual(yield* firstWith('TurnFinished'), [
        TurnFinished.make({
          turn: 1,
          prompt: 'Edit a',
          files: [{ path: 'a.txt', status: 'modified', added: 1, deleted: 0, binary: false }]
        })
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('reports a run outside a git repository as not a repository', () =>
    Effect.gen(function* () {
      const { updates } = yield* startPlugin({ repository: false })

      const first = yield* Stream.runHead(Stream.map(updates, (value) => decodeChanges(value)))

      assert.deepStrictEqual(first, Option.some(NotARepository.make({})))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live(
    'reports a run outside a git repository as not a repository in every working-tree view',
    () =>
      Effect.gen(function* () {
        const { followView } = yield* startPlugin({ repository: false })
        const views = [Uncommitted.make({}), SinceSessionStart.make({}), BranchVsBase.make({})]

        const firsts = yield* Effect.forEach(views, (view) =>
          Effect.flatMap(followView(view), Stream.runHead)
        )

        assert.deepStrictEqual(firsts, [
          Option.some(NotARepository.make({})),
          Option.some(NotARepository.make({})),
          Option.some(NotARepository.make({}))
        ])
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('reports a working-tree view of an unknown run as unavailable', () =>
    Effect.gen(function* () {
      const { followView } = yield* startPlugin({ repository: true })

      const first = yield* Effect.flatMap(
        followView(Uncommitted.make({}), 'bbbbbbbb-0000-4000-8000-000000000002'),
        Stream.runHead
      )

      assert.deepStrictEqual(first, Option.some(ViewUnavailable.make({})))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('reads a working-tree view again after a turn snapshot of the run', () =>
    Effect.gen(function* () {
      const { publish, write, followView } = yield* startPlugin({ repository: true })
      const seen = yield* Queue.unbounded<WorkingTreeChanges>()
      yield* Effect.flatMap(followView(Uncommitted.make({})), (stream) =>
        Stream.runForEach(stream, (changes) => Queue.offer(seen, changes))
      ).pipe(Effect.forkScoped({ startImmediately: true }))
      const before = yield* Queue.take(seen)
      yield* write('a.txt', 'one\ntwo\n')

      yield* publish(
        PaneEvents.PaneUserMessagesSent.make({
          paneId: RUN,
          messages: [{ id: 'm1', text: 'Edit a' }]
        })
      )

      assert.deepStrictEqual(before._tag === 'ViewFiles' ? before.files : before, [])
      const after = yield* Queue.take(seen)
      assert.deepStrictEqual(after._tag === 'ViewFiles' ? after.files : after, [
        { path: 'a.txt', status: 'modified', added: 1, deleted: 0, binary: false }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('returns the patch of a file in a reading the view reported', () =>
    Effect.gen(function* () {
      const { write, followView, fileDiff } = yield* startPlugin({ repository: true })
      yield* write('a.txt', 'one\ntwo\n')
      const view = yield* Effect.flatMap(followView(Uncommitted.make({})), Stream.runHead)
      const reading = Option.getOrThrow(view)
      assert.strictEqual(reading._tag, 'ViewFiles')

      const patch = yield* fileDiff(
        Schema.encodeSync(ViewComparison)(
          ViewComparison.make({ reading: (reading as ViewFiles).reading })
        ),
        'a.txt'
      )

      assert.include(patch as string, '+two\n')
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('rejects a patch request whose reading is not one the view reported', () =>
    Effect.gen(function* () {
      const { fileDiff } = yield* startPlugin({ repository: true })

      const result = yield* Effect.result(
        fileDiff({ _tag: 'ViewComparison', reading: 'HEAD..--output=x' }, 'a.txt')
      )

      assert.isTrue(Result.isFailure(result) && result.failure._tag === 'PluginCallInvalid')
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
