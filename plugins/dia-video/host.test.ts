import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { MetaRepoKey, type SessionAdditions } from '@dia-plugin/dia-meta/contract'
import { RunsKey } from '@dia-plugin/dia-runs/runs'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { Deferred, Effect, FileSystem, Option, Stream } from 'effect'
import { servePluginCall } from '../../src/host/plugins/plugin-messages'
import { makePluginDatabase } from '../../src/host/services/database'
import runsSetup from '../dia-runs/host'
import videoSetup from './host'

const VIDEO_LINE =
  'To show the user a video file on this computer, write ![title](<path/to/video.webm>) in your reply, with forward slashes in the path. .webm and .mp4 files play inline.'

const manifest: PluginManifest = {
  name: 'dia-runs',
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts'
}

const sessionPrompt = (
  metaAppend: SessionAdditions['systemPromptAppend'] | undefined,
  own?: string
) =>
  Effect.gen(function* () {
    const prompt = yield* Deferred.make<string>()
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
    const providers: PluginSetup<HostPluginContext> = (ctx) =>
      Effect.gen(function* () {
        yield* ctx.provide(AgentAdaptersKey, agentAdapters as never)
        if (metaAppend !== undefined) {
          yield* ctx.provide(MetaRepoKey, {
            forNewSession: Effect.succeed({ systemPromptAppend: metaAppend, pluginPaths: [] })
          })
        }
      })
    const setups: Record<string, PluginSetup<HostPluginContext>> = {
      'test-providers': providers,
      'dia-runs': runsSetup,
      'dia-video': videoSetup
    }
    const fs = yield* FileSystem.FileSystem
    const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-video-host-' })
    const registry = yield* makePluginRegistry<HostPluginContext>({
      catalog: {
        names: () => Effect.succeed(Object.keys(setups)),
        resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
      },
      loader: {
        peek: (name) => Effect.succeed({ ...manifest, name }),
        load: (name, _root, use) =>
          use({
            manifest: { ...manifest, name },
            resolveSetup: Effect.succeed(Option.some(setups[name])),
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
          database: makePluginDatabase(`${dataDir}/${services.name}.db`, services.name),
          serve
        } as unknown as HostPluginContext)
      }
    })
    for (const name of Object.keys(setups)) yield* registry.load(name)

    const runs = Option.getOrThrow(yield* registry.inject(RunsKey))
    yield* runs
      .start({
        cwd: '/repo',
        model: 'm',
        backend: 'fake',
        thinkingLevel: 'adaptive',
        permissionMode: 'default',
        text: 'tidy the README',
        ...(own === undefined ? {} : { systemPromptAppend: own })
      })
      .pipe(Effect.forkScoped)

    return yield* Deferred.await(prompt)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('dia-video session system prompt', () => {
  it.live('tells the agent how to show a video when no meta repo is loaded', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* sessionPrompt(undefined), VIDEO_LINE)
    })
  )

  it.live('keeps the meta repo text before the video line', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* sessionPrompt('From meta.'), `From meta.\n\n${VIDEO_LINE}`)
    })
  )

  it.live("keeps the run's own text after the video line", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* sessionPrompt('From meta.', 'You are a reviewer.'),
        `From meta.\n\n${VIDEO_LINE}\n\nYou are a reviewer.`
      )
    })
  )
})
