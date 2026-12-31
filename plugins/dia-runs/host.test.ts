import { type HostPluginContext, type PluginSetup, RunsKey } from '@dia/plugin'
import { AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { MetaRepoKey } from '@dia-plugin/dia-meta/contract'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { Deferred, Effect, FileSystem, Option, Stream } from 'effect'
import { callPlugin, servePluginCall } from '../../src/host/plugins/plugin-messages'
import { makePluginDatabase } from '../../src/host/services/database'
import { StartRun } from './calls'
import setup from './host'
import { SystemPromptHook } from './system-prompt'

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

const sessionPromptWith = (interceptors: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const prompt = yield* Deferred.make<string>()
    const inputs: Array<{ readonly runId: string; readonly directory: string }> = []
    const adapter = {
      id: 'fake',
      backend: {
        openSession: ({ systemPromptAppend }: { readonly systemPromptAppend: string }) =>
          Deferred.succeed(prompt, systemPromptAppend).pipe(Effect.andThen(Effect.never))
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
        yield* ctx.provide(MetaRepoKey, {
          forNewSession: Effect.succeed({ systemPromptAppend: 'From meta.', pluginPaths: [] })
        })
        for (const line of interceptors) {
          yield* ctx.intercept(SystemPromptHook, (input, next) =>
            Effect.map(next, (lines) => {
              inputs.push(input)
              return [...lines, line]
            })
          )
        }
      })
    )

    yield* callPlugin(registry, {
      plugin: NAME,
      tag: 'StartRun',
      payload: StartRun.payloadSchema.make({
        cwd: '/repo',
        model: 'm',
        backend: 'fake',
        thinkingLevel: 'adaptive',
        permissionMode: 'default',
        text: 'tidy the README'
      }),
      call: { id: 'call-1', resent: false }
    }).pipe(Effect.forkScoped)

    return { prompt: yield* Deferred.await(prompt), inputs }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('dia-runs session system prompt', () => {
  it.live('holds only the meta repo text while no plugin intercepts the hook', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* sessionPromptWith([])).prompt, 'From meta.')
    })
  )

  it.live('adds the line of every interceptor after the meta repo text', () =>
    Effect.gen(function* () {
      const { prompt, inputs } = yield* sessionPromptWith(['First line.', 'Second line.'])

      assert.sameMembers(prompt.split('\n\n').slice(1), ['First line.', 'Second line.'])
      assert.isTrue(prompt.startsWith('From meta.'))
      assert.deepStrictEqual(
        inputs.map((input) => input.directory),
        ['/repo', '/repo']
      )
    })
  )
})
