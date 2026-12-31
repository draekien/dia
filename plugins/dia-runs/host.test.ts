import { type HostPluginContext, type PluginSetup, RunsKey } from '@dia/plugin'
import { AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { MetaRepoKey, type SessionAdditions } from '@dia-plugin/dia-meta/contract'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, FileSystem, Option, Stream } from 'effect'
import { callPlugin, servePluginCall } from '../../src/host/plugins/plugin-messages'
import { makePluginDatabase } from '../../src/host/services/database'
import { GetSlashCommands, StartRun } from './calls'
import setup from './host'

const NAME = 'dia-runs'

const manifest: PluginManifest = {
  name: NAME,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
}

const PROVIDER = 'test-providers'

const startPlugins = (provider: PluginSetup<HostPluginContext>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-runs-host-' })
    const registry = yield* makePluginRegistry<HostPluginContext>({
      catalog: {
        names: () => Effect.succeed([PROVIDER, NAME]),
        resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
      },
      loader: {
        peek: (name) => Effect.succeed({ ...manifest, name }),
        load: (name, _root, use) =>
          use({
            manifest: { ...manifest, name },
            resolveSetup: Effect.succeed(Option.some(name === NAME ? setup : provider)),
            importers: []
          })
      },
      extend: (services) => {
        const served = new Set<string>()
        const serve: HostPluginContext['serve'] = (rpc, handler) =>
          servePluginCall(services, served, rpc, handler)
        return Effect.succeed({
          ...services,
          dataDir,
          database: makePluginDatabase(`${dataDir}/data.db`, services.name),
          serve
        } as unknown as HostPluginContext)
      }
    })
    yield* registry.load(PROVIDER)
    yield* registry.load(NAME)
    return registry
  })

const startPlugin = startPlugins(() => Effect.void)

describe('dia-runs host entry', () => {
  it.live('starts the run StartRun names on the backend it names', () =>
    Effect.gen(function* () {
      const registry = yield* startPlugin
      const runs = Option.getOrThrow(yield* registry.inject(RunsKey))

      yield* callPlugin(registry, {
        plugin: NAME,
        tag: 'StartRun',
        payload: StartRun.payloadSchema.make({
          cwd: '/repo',
          model: 'm',
          backend: 'other',
          thinkingLevel: 'adaptive',
          permissionMode: 'default',
          text: 'tidy the README'
        }),
        call: { id: 'call-1', resent: false }
      })

      assert.deepStrictEqual(
        (yield* runs.list).map((run) => run.backend),
        ['other']
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})

const VIDEO_LINE =
  'To show the user a video file on this computer, write ![title](<path/to/video.webm>) in your reply, with forward slashes in the path. .webm and .mp4 files play inline.'

const additionsSent = (metaAppend: string | undefined) =>
  Effect.gen(function* () {
    const sent: Array<SessionAdditions> = []
    const adapter = {
      id: 'fake',
      backend: {
        slashCommands: (_cwd: string, additions: SessionAdditions) =>
          Effect.sync(() => {
            sent.push(additions)
            return []
          })
      }
    }
    const agentAdapters = {
      register: () => Effect.void,
      get: () => Effect.succeed(Option.some(adapter)),
      models: () => Stream.never,
      adapters: Stream.concat(Stream.succeed([]), Stream.never)
    }
    const registry = yield* startPlugins((ctx) =>
      Effect.gen(function* () {
        yield* ctx.provide(AgentAdaptersKey, agentAdapters as never)
        if (metaAppend !== undefined) {
          yield* ctx.provide(MetaRepoKey, {
            forNewSession: Effect.succeed({ systemPromptAppend: metaAppend, pluginPaths: [] })
          })
        }
      })
    )

    yield* callPlugin(registry, {
      plugin: NAME,
      tag: 'GetSlashCommands',
      payload: GetSlashCommands.payloadSchema.make({ adapter: 'fake', cwd: '/repo' }),
      call: { id: 'call-1', resent: false }
    })

    return sent.map((additions) => additions.systemPromptAppend)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('dia-runs session system prompt', () => {
  it.live('tells the agent how to show a video when no meta repo is loaded', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* additionsSent(undefined), [VIDEO_LINE])
    })
  )

  it.live('keeps the meta repo text before the video line', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* additionsSent('From meta.'), [`From meta.\n\n${VIDEO_LINE}`])
    })
  )
})
