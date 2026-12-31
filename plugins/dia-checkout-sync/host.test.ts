import { directoryKey, type HostPluginContext, type PluginSetup } from '@dia/plugin'
import { type Git, GitKey, makeGit } from '@dia-plugin/dia-git/git'
import { type RunInfo, type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import { ProjectId, type Workspace } from '@dia-plugin/dia-workspace/workspace'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Path,
  Schema,
  type Scope,
  Stream
} from 'effect'
import { servePluginCall, subscribePlugin } from '../../src/host/plugins/plugin-messages'
import { CheckoutSyncStatus, Skipped, SyncEvery, ThreadRunning, UpToDate } from './calls'
import setup from './host'

const CHECKOUT_SYNC = 'dia-checkout-sync'
const GIT = 'fake-git'
const RUNS = 'fake-runs'
const BUSY_RUN = 'aaaaaaaa-0000-4000-8000-000000000001'

const runInfo = (runId: string, cwd: string): RunInfo => ({
  runId,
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

const fakeRuns = (busyCwd: string): Runs => {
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
    busy: Stream.make([BUSY_RUN]),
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
    list: Effect.succeed([runInfo(BUSY_RUN, busyCwd)]),
    runIds: Effect.succeedNone,
    openInTab: nothing,
    changes: Stream.empty,
    discoverSessions: () => Effect.succeed([]),
    defaultSelection: Effect.succeedNone
  }
}

/** The real `Git` with every call the sync makes answered as for a clean checkout on `main` at `origin/main`. */
const upToDateGit = (git: Git): Git => ({
  ...git,
  remoteUrl: () => Effect.succeedSome('https://example.com/repo.git'),
  fetch: () => Effect.void,
  createMissingRemoteHead: () => Effect.void,
  remoteHead: () => Effect.succeedSome('origin/main'),
  resolveCommit: () => Effect.succeedSome('abc'),
  currentBranch: () => Effect.succeedSome('main'),
  status: () => Effect.succeed([]),
  log: () => Effect.succeed('')
})

const manifestOf = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const decodeStatus = Schema.decodeUnknownSync(CheckoutSyncStatus)

const start = (workspaceArrives: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-checkout-sync-host-' })
    const dataDir = path.join(root, 'data')
    yield* fs.makeDirectory(dataDir)
    const idle = path.join(root, 'idle')
    const busy = path.join(root, 'busy')
    const project = (n: number, directory: string) =>
      Effect.map(directoryKey(directory), (key) => ({
        projectId: ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`),
        directory,
        directoryKey: key,
        displayName: `project ${n}`,
        isGitRepo: true
      }))
    const workspace: Workspace = {
      projects: [
        { project: yield* project(1, idle), tabs: [] },
        { project: yield* project(2, busy), tabs: [] }
      ],
      visibleTab: null
    }
    const git = upToDateGit(yield* makeGit)
    const setups: Record<string, PluginSetup<HostPluginContext>> = {
      [CHECKOUT_SYNC]: setup,
      [GIT]: (ctx) => ctx.provide(GitKey, git),
      [RUNS]: (ctx) => ctx.provide(RunsKey, fakeRuns(busy))
    }
    const registry = yield* makePluginRegistry<HostPluginContext>({
      catalog: {
        names: () => Effect.succeed([GIT, RUNS, CHECKOUT_SYNC]),
        resolve: (name) => Effect.succeedSome({ root: name, origin: 'default' as const })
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
        return Effect.succeed({
          ...services,
          serve,
          dataDir,
          whenProvided: ((keys, inner) =>
            (keys[0] as unknown) === WorkspaceKey
              ? inner({
                  workspace: {
                    changes: Stream.fromEffect(Effect.as(workspaceArrives, workspace)),
                    renameTab: () => Effect.die('not called'),
                    selectTab: () => Effect.die('not called')
                  }
                } as never)
              : services.whenProvided(keys, inner)) as HostPluginContext['whenProvided']
        } as unknown as HostPluginContext)
      }
    })
    yield* registry.load(GIT)
    yield* registry.load(RUNS)
    yield* registry.load(CHECKOUT_SYNC)
    const updates = yield* subscribePlugin(registry, {
      plugin: CHECKOUT_SYNC,
      tag: 'FollowCheckoutSync',
      payload: {}
    })
    const statuses = updates.pipe(Stream.map((value) => decodeStatus(value)))
    const statusWhere = (done: (status: CheckoutSyncStatus) => boolean) =>
      statuses.pipe(
        Stream.filter(done),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.forkScoped({ startImmediately: true })
      )
    return { registry, statusWhere }
  })

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('dia-checkout-sync host entry', { timeout: 20_000 }, () => {
  it.live('syncs each project at start and skips the one a busy run works in', () =>
    live(
      Effect.gen(function* () {
        const { statusWhere } = yield* start()

        const status = yield* Fiber.join(yield* statusWhere((s) => s.projects.length === 2))

        assert.deepStrictEqual(status.schedule, SyncEvery.make({ minutes: 5 }))
        assert.deepStrictEqual(
          status.projects.map((p) => [p.name, p.outcome]),
          [
            ['project 1', UpToDate.make({})],
            ['project 2', Skipped.make({ reason: ThreadRunning.make({}) })]
          ]
        )
      })
    )
  )

  it.live('shows no projects while git is withdrawn, and syncs again when it returns', () =>
    live(
      Effect.gen(function* () {
        const { registry, statusWhere } = yield* start()
        yield* Fiber.join(yield* statusWhere((s) => s.projects.length === 2))

        const cleared = yield* statusWhere((s) => s.projects.length === 0)
        yield* registry.unload(GIT)
        const withdrawn = yield* Fiber.join(cleared)

        const resynced = yield* statusWhere((s) => s.projects.length === 2)
        yield* registry.load(GIT)
        const restored = yield* Fiber.join(resynced)

        assert.deepStrictEqual(withdrawn.schedule, SyncEvery.make({ minutes: 5 }))
        assert.strictEqual(restored.projects.length, 2)
      })
    )
  )

  it.live(
    'waits for the workspace before the first sync when it arrives after the plugin loads',
    () =>
      live(
        Effect.gen(function* () {
          const arrived = yield* Deferred.make<void>()
          const { statusWhere } = yield* start(Deferred.await(arrived))
          const synced = yield* statusWhere((s) => s.projects.length === 2)
          yield* Effect.sleep(Duration.millis(200))

          yield* Deferred.succeed(arrived, undefined)

          const status = yield* Fiber.join(synced).pipe(
            Effect.timeoutOrElse({
              duration: Duration.seconds(5),
              orElse: () => Effect.die('no sync ran after the workspace arrived')
            })
          )
          assert.strictEqual(status.projects.length, 2)
        })
      )
  )
})
