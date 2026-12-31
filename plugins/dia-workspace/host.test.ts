import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import { type RunInfo, type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry, type PluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, FileSystem, Option, type Scope, Stream } from 'effect'
import { callPlugin, servePluginCall } from '../../src/host/plugins/plugin-messages'
import { makePluginDatabase, openDatabase } from '../../src/host/services/database'
import { kernelMigrations } from '../../src/host/services/kernel-migrations'
import setup from './host'
import { AgentName, ProjectId, type Workspace } from './workspace'

const WORKSPACE_PLUGIN = 'dia-workspace'
const RUNS_PLUGIN = 'dia-runs'
const PANE = '00000000-0000-4000-8000-000000000001'

const legacyWorkspace = JSON.stringify({
  version: 2,
  workspace: {
    projects: [
      {
        project: {
          projectId: ProjectId.make('55555555-5555-4555-8555-555555555555'),
          directory: '/repo',
          directoryKey: '/repo',
          displayName: 'repo',
          isGitRepo: false
        },
        tabs: [
          {
            name: AgentName.make('heron'),
            config: {
              paneId: PANE,
              cwd: '/repo',
              model: 'm',
              backend: 'dia-claude-code',
              thinkingLevel: 'adaptive',
              permissionMode: 'default'
            },
            archived: false,
            sessionId: 's-old'
          }
        ]
      }
    ],
    visibleTab: PANE
  }
})

const listedRun = {
  runId: PANE,
  sessionId: Option.some(SessionId.make('s-new')),
  permissionMode: 'plan'
} as unknown as RunInfo

const runsListing = (runs: ReadonlyArray<RunInfo>): Runs =>
  new Proxy(
    { list: Effect.succeed(runs), changes: Stream.never, busy: Stream.never },
    {
      get: (target, member) => (member in target ? Reflect.get(target, member) : () => Effect.void),
      has: () => true
    }
  ) as unknown as Runs

const manifestOf = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
})

const startHost = Effect.fnUntraced(function* (userData: string) {
  const fs = yield* FileSystem.FileSystem
  const dataDir = `${userData}/plugins/${WORKSPACE_PLUGIN}`
  yield* fs.makeDirectory(dataDir, { recursive: true })
  const runs: PluginSetup<HostPluginContext> = (ctx) =>
    ctx.provide(RunsKey, runsListing([listedRun]))
  const setups: Record<string, PluginSetup<HostPluginContext>> = {
    [WORKSPACE_PLUGIN]: setup,
    [RUNS_PLUGIN]: runs
  }
  return yield* makePluginRegistry<HostPluginContext>({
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
    extend: (services) => {
      const served = new Set<string>()
      return Effect.succeed({
        ...services,
        dataDir,
        database: makePluginDatabase(`${dataDir}/data.db`, services.name),
        onPathsMoved: () => Effect.void,
        serve: (rpc: never, handler: never) => servePluginCall(services, served, rpc, handler)
      } as unknown as HostPluginContext)
    }
  })
})

let calls = 0

const storedTab = (registry: PluginRegistry) =>
  Effect.gen(function* () {
    const workspace = (yield* callPlugin(registry, {
      plugin: WORKSPACE_PLUGIN,
      tag: 'GetWorkspace',
      payload: {},
      call: { id: `call-${++calls}`, resent: false }
    })) as Workspace
    const tab = workspace.projects[0]?.tabs[0]
    return [tab?.sessionId, tab?.config.permissionMode] as ReadonlyArray<string | undefined>
  })

const settle = Effect.gen(function* () {
  for (let i = 0; i < 200; i++) yield* Effect.yieldNow
})

const inUserData = <A, E>(
  body: (userData: string) => Effect.Effect<A, E, FileSystem.FileSystem | Scope.Scope>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const userData = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-workspace-host-' })
    yield* fs.writeFileString(`${userData}/workspace.json`, legacyWorkspace)
    return yield* body(userData)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('dia-workspace host entry', () => {
  it.effect('imports workspace.json when host.db holds no workspace row', () =>
    inUserData((userData) =>
      Effect.gen(function* () {
        yield* openDatabase(`${userData}/host.db`, kernelMigrations)
        const registry = yield* startHost(userData)

        yield* registry.load(WORKSPACE_PLUGIN)

        assert.deepStrictEqual(yield* storedTab(registry), ['s-old', 'default'])
      })
    )
  )

  it.effect('stores the session id and permission mode a run changed while it was unloaded', () =>
    inUserData((userData) =>
      Effect.gen(function* () {
        const registry = yield* startHost(userData)
        yield* registry.load(WORKSPACE_PLUGIN)
        yield* registry.unload(WORKSPACE_PLUGIN)
        yield* registry.load(RUNS_PLUGIN)

        yield* registry.load(WORKSPACE_PLUGIN)
        yield* settle

        assert.deepStrictEqual(yield* storedTab(registry), ['s-new', 'plan'])
      })
    )
  )
})
