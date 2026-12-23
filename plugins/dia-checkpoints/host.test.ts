import {
  Attention,
  type CommittedEvent,
  type Git,
  GitKey,
  type HostPluginContext,
  PaneEvents,
  type PluginSetup,
  type RunChange,
  RunDeleted,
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
import { ConversationCleared } from '@shared/domain/agent-event'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import {
  Effect,
  FileSystem,
  Option,
  Path,
  PubSub,
  Queue,
  Result,
  Schedule,
  Schema,
  type Scope,
  Stream
} from 'effect'
import {
  callPlugin,
  servePluginCall,
  subscribePlugin
} from '../../src/host/plugins/plugin-messages'
import {
  BranchVsBase,
  NoTurns,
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
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const DELETED = 'cccccccc-0000-4000-8000-000000000003'

const runInfo = (cwd: string, runId = RUN, sourceDirectory = cwd): RunInfo => ({
  runId,
  cwd,
  sourceDirectory,
  model: 'sonnet',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default',
  sessionId: Option.none(),
  status: 'running',
  live: true
})

const fakeRuns = (
  list: ReadonlyArray<RunInfo>,
  changes: PubSub.PubSub<RunChange>,
  ids?: ReadonlyArray<string>
): Runs => {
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
    addLifecycleHook: nothing,
    markDirectoryCreated: nothing,
    end: nothing,
    holdRun: nothing,
    retire: nothing,
    list: Effect.succeed(list),
    runIds: Effect.succeed(Option.some(ids ?? list.map((run) => run.runId))),
    openInTab: nothing,
    changes: Stream.fromPubSub(changes),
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

const recordsOf = (git: Git, directory: string) =>
  Effect.map(git.refs(directory, 'refs/dia/checkpoints/'), (refs) => refs.map((ref) => ref.name))

const pollUntil = (
  read: Effect.Effect<ReadonlyArray<string>, unknown>,
  done: (names: ReadonlyArray<string>) => boolean
) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced('20 millis') }),
    Effect.timeout('5 seconds')
  )

const refsUntil = (git: Git, directory: string, done: (names: ReadonlyArray<string>) => boolean) =>
  pollUntil(recordsOf(git, directory), done)

const lacks = (runId: string) => (names: ReadonlyArray<string>) =>
  names.every((name) => !name.includes(runId))

const recordTurn = (git: Git, directory: string, runId: string) =>
  git.snapshot(
    directory,
    [`refs/dia/checkpoints/${runId}/1/start`, `refs/dia/checkpoints/${runId}/1/end`],
    'Turn'
  )

interface StartOptions {
  readonly repository: boolean
  readonly runs?: (directory: string) => ReadonlyArray<RunInfo>
  readonly runIds?: ReadonlyArray<string>
  readonly before?: (git: Git, directory: string) => Effect.Effect<void, unknown>
}

const startPlugin = Effect.fnUntraced(function* (options: StartOptions) {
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
  if (options.before !== undefined) yield* options.before(git, directory)
  const changes = yield* PubSub.unbounded<RunChange>()

  const committed = yield* PubSub.unbounded<CommittedEvent>()
  let sequence = 0
  const publish = (event: StoredEvent) =>
    PubSub.publish(committed, { runId: RUN, sequence: ++sequence, event })
  const provideFakes: PluginSetup<HostPluginContext> = (ctx) =>
    Effect.gen(function* () {
      yield* ctx.provide(
        RunsKey,
        fakeRuns(options.runs?.(directory) ?? [runInfo(directory)], changes, options.runIds)
      )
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
  const fileDiff = (comparison: unknown, path: string, previousPath?: string) =>
    callPlugin(registry, {
      plugin: CHECKPOINTS,
      tag: 'GetFileDiff',
      payload: {
        runId: RUN,
        comparison,
        path,
        ...(previousPath === undefined ? {} : { previousPath })
      },
      call: { id: `diff-${path}`, resent: false }
    })
  const deleteRun = (runId: string, sourceDirectory: string) =>
    PubSub.publish(changes, RunDeleted.make({ runId, sourceDirectory }))
  return { updates, publish, write, followView, fileDiff, deleteRun, git, directory }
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

  it.live('starts the turns and the session baseline over after a conversation reset', () =>
    Effect.gen(function* () {
      const { updates, publish, write, followView } = yield* startPlugin({ repository: true })
      const seen = yield* Queue.unbounded<ReadonlyArray<TurnChanges>>()
      yield* updates.pipe(
        Stream.map((value) => decodeChanges(value)),
        Stream.filter((changes) => changes._tag === 'RunTurns'),
        Stream.runForEach((changes) => Queue.offer(seen, changes.turns)),
        Effect.forkScoped({ startImmediately: true })
      )
      const turnsUntil = (done: (turns: ReadonlyArray<TurnChanges>) => boolean) =>
        Queue.take(seen).pipe(Effect.repeat({ until: done }), Effect.timeout('5 seconds'))
      const send = (id: string, text: string) =>
        publish(PaneEvents.PaneUserMessagesSent.make({ paneId: RUN, messages: [{ id, text }] }))
      const complete = publish(
        PaneEvents.PaneAttentionChanged.make({
          paneId: RUN,
          attention: Attention.Completed.make({})
        })
      )
      const currentView = (view: WorkingTreeView) =>
        Effect.flatMap(followView(view), Stream.runHead)
      const filesIn = (view: Option.Option<WorkingTreeChanges>) =>
        Option.isSome(view) && view.value._tag === 'ViewFiles'
          ? view.value.files.map((file) => file.path)
          : view
      yield* turnsUntil((turns) => turns.length === 0)
      yield* send('m1', 'Add before.txt')
      yield* turnsUntil((turns) => turns.length === 1)
      yield* write('before.txt', 'x\n')
      yield* complete
      yield* send('m2', '/clear')
      yield* turnsUntil((turns) => turns.length === 2)

      yield* publish(ConversationCleared.make({}))
      yield* complete

      yield* turnsUntil((turns) => turns.length === 0)
      assert.deepStrictEqual(
        yield* currentView(SinceSessionStart.make({})),
        Option.some(NoTurns.make({}))
      )
      assert.deepStrictEqual(filesIn(yield* currentView(Uncommitted.make({}))), ['before.txt'])
      yield* send('m3', 'Add after.txt')
      yield* turnsUntil((turns) => turns.length === 1)
      yield* write('after.txt', 'y\n')
      yield* complete
      assert.deepStrictEqual(yield* turnsUntil((turns) => turns[0]?._tag === 'TurnFinished'), [
        TurnFinished.make({
          turn: 1,
          prompt: 'Add after.txt',
          files: [{ path: 'after.txt', status: 'added', added: 1, deleted: 0, binary: false }]
        })
      ])
      assert.deepStrictEqual(filesIn(yield* currentView(SinceSessionStart.make({}))), ['after.txt'])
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

  it.live('returns the rename patch between the two paths a patch request names', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { directory, followView, fileDiff } = yield* startPlugin({ repository: true })
      yield* fs.rename(path.join(directory, 'a.txt'), path.join(directory, 'b.txt'))
      const view = yield* Effect.flatMap(followView(Uncommitted.make({})), Stream.runHead)
      const reading = Option.getOrThrow(view)
      assert.strictEqual(reading._tag, 'ViewFiles')

      const patch = yield* fileDiff(
        Schema.encodeSync(ViewComparison)(
          ViewComparison.make({ reading: (reading as ViewFiles).reading })
        ),
        'b.txt',
        'a.txt'
      )

      assert.include(patch as string, 'rename from a.txt\nrename to b.txt\n')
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

describe('dia-checkpoints record pruning', { timeout: 30_000 }, () => {
  const deletedUntil = (
    started: Effect.Success<ReturnType<typeof startPlugin>>,
    runId: string,
    sourceDirectory: string
  ) =>
    pollUntil(
      Effect.andThen(
        started.deleteRun(runId, sourceDirectory),
        recordsOf(started.git, started.directory)
      ),
      lacks(runId)
    )

  const recordsAfterDeletionAt = (
    unusable: (
      repository: string
    ) => Effect.Effect<string, unknown, Scope.Scope | FileSystem.FileSystem>
  ) =>
    Effect.gen(function* () {
      const started = yield* startPlugin({ repository: true })
      yield* started.deleteRun(OTHER, yield* unusable(started.directory))

      yield* started.publish(
        PaneEvents.PaneUserMessagesSent.make({ paneId: RUN, messages: [{ id: 'm1', text: 'Go' }] })
      )

      return yield* refsUntil(started.git, started.directory, (current) => current.length > 0)
    })

  it.live("deletes every record of a deleted run and keeps another run's records", () =>
    Effect.gen(function* () {
      const started = yield* startPlugin({
        repository: true,
        runs: (directory) => [runInfo(directory, RUN), runInfo(directory, OTHER)]
      })
      yield* recordTurn(started.git, started.directory, RUN)
      yield* recordTurn(started.git, started.directory, OTHER)
      yield* started.git.snapshot(
        started.directory,
        [`refs/dia/checkpoints/${RUN}/working-tree`],
        'Working tree'
      )

      const names = yield* deletedUntil(started, RUN, started.directory)

      assert.deepStrictEqual(names, [
        `refs/dia/checkpoints/${OTHER}/1/end`,
        `refs/dia/checkpoints/${OTHER}/1/start`
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('keeps recording after a deleted run names a directory that does not exist', () =>
    Effect.gen(function* () {
      const names = yield* recordsAfterDeletionAt((repository) =>
        Effect.succeed(`${repository}-gone`)
      )

      assert.deepStrictEqual(names, [`refs/dia/checkpoints/${RUN}/1/start`])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('keeps recording after a deleted run names a directory outside any repository', () =>
    Effect.gen(function* () {
      const names = yield* recordsAfterDeletionAt(() =>
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.makeTempDirectoryScoped({ prefix: 'dia-checkpoints-plain-' })
        )
      )

      assert.deepStrictEqual(names, [`refs/dia/checkpoints/${RUN}/1/start`])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('deletes at load the records of every run id that has no row', () =>
    Effect.gen(function* () {
      const started = yield* startPlugin({
        repository: true,
        before: (git, directory) =>
          Effect.all([
            recordTurn(git, directory, RUN),
            recordTurn(git, directory, OTHER),
            recordTurn(git, directory, DELETED)
          ]),
        runs: (directory) => [
          runInfo(directory, RUN),
          { ...runInfo(directory, OTHER), status: 'archived', live: false }
        ]
      })

      const names = yield* refsUntil(started.git, started.directory, lacks(DELETED))

      assert.deepStrictEqual(names, [
        `refs/dia/checkpoints/${RUN}/1/end`,
        `refs/dia/checkpoints/${RUN}/1/start`,
        `refs/dia/checkpoints/${OTHER}/1/end`,
        `refs/dia/checkpoints/${OTHER}/1/start`
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('keeps at load the records of a run whose row the run list leaves out', () =>
    Effect.gen(function* () {
      const started = yield* startPlugin({
        repository: true,
        before: (git, directory) =>
          Effect.all([
            recordTurn(git, directory, RUN),
            recordTurn(git, directory, OTHER),
            recordTurn(git, directory, DELETED)
          ]),
        runs: (directory) => [runInfo(directory, RUN)],
        runIds: [RUN, OTHER]
      })

      const names = yield* refsUntil(started.git, started.directory, lacks(DELETED))

      assert.deepStrictEqual(names, [
        `refs/dia/checkpoints/${RUN}/1/end`,
        `refs/dia/checkpoints/${RUN}/1/start`,
        `refs/dia/checkpoints/${OTHER}/1/end`,
        `refs/dia/checkpoints/${OTHER}/1/start`
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("sweeps through a worktree run's source directory when its worktree is gone", () =>
    Effect.gen(function* () {
      const started = yield* startPlugin({
        repository: true,
        before: (git, directory) =>
          Effect.all([recordTurn(git, directory, RUN), recordTurn(git, directory, DELETED)]),
        runs: (directory) => [runInfo(`${directory}-trees/calm-otter`, RUN, directory)]
      })

      const names = yield* refsUntil(started.git, started.directory, lacks(DELETED))

      assert.deepStrictEqual(names, [
        `refs/dia/checkpoints/${RUN}/1/end`,
        `refs/dia/checkpoints/${RUN}/1/start`
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('keeps the records in a repository that no row names', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const git = yield* makeGit
      const unnamed = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkpoints-unnamed-' })
      yield* Effect.addFinalizer(() => git.stopFsmonitor(unnamed))
      yield* git.init(unnamed)
      yield* recordTurn(git, unnamed, DELETED)
      const started = yield* startPlugin({
        repository: true,
        before: (git, directory) => recordTurn(git, directory, DELETED)
      })
      yield* refsUntil(started.git, started.directory, (current) => current.length === 0)

      assert.deepStrictEqual(yield* recordsOf(git, unnamed), [
        `refs/dia/checkpoints/${DELETED}/1/end`,
        `refs/dia/checkpoints/${DELETED}/1/start`
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
