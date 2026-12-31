import { NodePath } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { emptyPaneChatState } from '@shared/domain/pane-chat'
import type { PluginServices } from '@shared/plugin/api'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import { fakeUse } from '@shared/plugin/plugin-registry.fake'
import { Effect, FileSystem, Layer, Option, Schema, Stream } from 'effect'
import { Rpc } from 'effect/rpc'
import { HostPlugins } from '../plugins/host-plugins'
import { servePluginCall } from '../plugins/plugin-messages'
import { InvalidOverrideError, PluginSources } from '../plugins/plugin-sources'
import { RendererBundles } from '../plugins/renderer-bundles'
import { BackgroundActivities } from '../services/background-activities'
import { EventHub } from '../services/event-hub'
import { RunEventLog } from '../services/run-event-log'
import { SettingsStore } from '../services/settings-store'
import { makeDiaRpcHandlers } from './rpc-handlers'

const OTHER_PANE_ID = '00000000-0000-4000-8000-00000000000b'

interface Harness {
  readonly calls: Array<string>
  readonly layer: Layer.Layer<
    | SettingsStore
    | EventHub
    | FileSystem.FileSystem
    | HostPlugins
    | PluginSources
    | RendererBundles
    | BackgroundActivities
    | RunEventLog
  >
}

interface HarnessOptions {
  readonly storedSettings?: Readonly<Record<string, unknown>>
  readonly pluginUse?: PluginRegistry['use']
}

const makeHarness = (options: HarnessOptions = {}): Harness => {
  const calls: Array<string> = []

  let projectsFolder = Option.none<string>()
  const settings = Layer.succeed(SettingsStore, {
    getStoredSettings: () => Effect.succeed(options.storedSettings ?? {}),
    getProjectsFolder: () => Effect.sync(() => projectsFolder),
    setProjectsFolder: (folder) =>
      Effect.sync(() => {
        projectsFolder = Option.some(folder)
      }),
    clearProjectsFolder: () =>
      Effect.sync(() => {
        projectsFolder = Option.none()
      }),
    getPluginOverrides: () => Effect.succeed({}),
    setPluginOverride: () => Effect.void,
    clearPluginOverride: () => Effect.void
  })

  const pluginInfo = (name: string) => ({
    name,
    category: 'feature' as const,
    origin: 'default' as const,
    root: `plugins/${name}`,
    status: { _tag: 'Loaded' as const },
    memoryBytes: 0,
    provides: []
  })

  const plugins = Layer.succeed(HostPlugins, {
    list: () => Effect.succeed([pluginInfo('chat')]),
    start: () => Effect.void,
    inject: () => Effect.succeed(Option.none()),
    use: options.pluginUse ?? (() => Effect.succeedNone),
    changes: Stream.empty,
    statusChanges: Stream.empty,
    load: (name) =>
      Effect.sync(() => {
        calls.push(`loadPlugin:${name}`)
        return pluginInfo(name)
      }),
    unload: (name) =>
      Effect.sync(() => {
        calls.push(`unloadPlugin:${name}`)
        return { ...pluginInfo(name), status: { _tag: 'Unloaded' as const } }
      })
  })

  const pluginSources = Layer.succeed(PluginSources, {
    names: () => Effect.succeed(['chat']),
    resolve: () => Effect.succeed(Option.none()),
    setOverride: (name, directory) =>
      directory === '/not-a-plugin'
        ? Effect.fail(new InvalidOverrideError({ message: 'no plugin.json' }))
        : Effect.sync(() => {
            calls.push(`setOverride:${name}:${directory}`)
          }),
    clearOverride: (name) =>
      Effect.sync(() => {
        calls.push(`clearOverride:${name}`)
      })
  })

  const activities = Layer.succeed(BackgroundActivities, {
    register: () => Effect.die(new Error('register not used by these tests')),
    list: Effect.succeed([]),
    runNow: (plugin, id) =>
      Effect.sync(() => {
        calls.push(`runActivity:${plugin}:${id}`)
      })
  })

  const paneChats = Layer.succeed(RunEventLog, {
    snapshot: (paneId: string) =>
      Effect.sync(() => {
        calls.push(`snapshot:${paneId}`)
        return { state: emptyPaneChatState, seq: 7 }
      }),
    seed: () => Effect.void,
    release: () => Effect.void
  } as unknown as RunEventLog['Service'])

  const hub = Layer.succeed(EventHub, {
    publish: () => Effect.void,
    subscribe: () => Stream.empty
  })

  return {
    calls,
    layer: Layer.mergeAll(
      settings,
      hub,
      FileSystem.layerNoop({}),
      plugins,
      pluginSources,
      Layer.succeed(RendererBundles, {
        within: (_root, _manifest, use) => use,
        read: () => Effect.succeed(Option.none())
      }),
      activities,
      paneChats
    )
  }
}

const withHandlers = <A, E>(
  harness: Harness,
  use: (handlers: Effect.Success<typeof makeDiaRpcHandlers>) => Effect.Effect<A, E>
) =>
  Effect.gen(function* () {
    const handlers = yield* makeDiaRpcHandlers
    return yield* use(handlers)
  }).pipe(Effect.provide(Layer.mergeAll(harness.layer, NodePath.layer)))

describe('Dia RPC handlers', () => {
  it.effect(
    'forwards LoadPlugin and UnloadPlugin to the plugin registry with the plugin name',
    () =>
      Effect.gen(function* () {
        const harness = makeHarness()

        const result = yield* withHandlers(harness, (handlers) =>
          Effect.gen(function* () {
            const loaded = yield* handlers.LoadPlugin({ name: 'chat' })
            const unloaded = yield* handlers.UnloadPlugin({ name: 'chat' })
            return [loaded.status._tag, unloaded.status._tag]
          })
        )

        assert.deepStrictEqual(result, ['Loaded', 'Unloaded'])
        assert.deepStrictEqual(harness.calls, ['loadPlugin:chat', 'unloadPlugin:chat'])
      })
  )

  it.effect('passes the RunActivity plugin and id to the background activities unchanged', () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* withHandlers(harness, (handlers) =>
        handlers.RunActivity({ plugin: 'claude-code', id: 'models' })
      )

      assert.deepStrictEqual(harness.calls, ['runActivity:claude-code:models'])
    })
  )

  it.effect('reports an override the sources refuse as Rejected with the reason', () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      const result = yield* withHandlers(harness, (handlers) =>
        Effect.gen(function* () {
          const applied = yield* handlers.SetPluginOverride({
            name: 'chat',
            directory: '/tree/chat'
          })
          const rejected = yield* handlers.SetPluginOverride({
            name: 'chat',
            directory: '/not-a-plugin'
          })
          return [applied, rejected]
        })
      )

      assert.deepStrictEqual(result, [
        { _tag: 'Applied' },
        { _tag: 'Rejected', message: 'no plugin.json' }
      ])
      assert.deepStrictEqual(harness.calls, ['setOverride:chat:/tree/chat'])
    })
  )

  it.effect('clears a plugin override through the sources', () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      yield* withHandlers(harness, (handlers) => handlers.ClearPluginOverride({ name: 'chat' }))

      assert.deepStrictEqual(harness.calls, ['clearOverride:chat'])
    })
  )

  it.effect('serves the chat snapshot of the pane named in a GetPaneChat payload', () =>
    Effect.gen(function* () {
      const harness = makeHarness()

      const snapshot = yield* withHandlers(harness, (handlers) =>
        handlers.GetPaneChat({ paneId: OTHER_PANE_ID })
      )

      assert.deepStrictEqual(harness.calls, [`snapshot:${OTHER_PANE_ID}`])
      assert.strictEqual(snapshot.seq, 7)
    })
  )

  it.effect('answers GetStoredSettings with what the settings store holds', () =>
    Effect.gen(function* () {
      const harness = makeHarness({ storedSettings: { sendMode: 'steer' } })

      const stored = yield* withHandlers(harness, (handlers) => handlers.GetStoredSettings())

      assert.deepStrictEqual(stored, { sendMode: 'steer' })
    })
  )

  it.effect('reports no projects folder when none is stored', () =>
    Effect.gen(function* () {
      const folder = yield* withHandlers(makeHarness(), (handlers) => handlers.GetProjectsFolder())

      assert.strictEqual(folder, null)
    })
  )

  it.effect('reports the projects folder a SetProjectsFolder stored', () =>
    Effect.gen(function* () {
      const folder = yield* withHandlers(makeHarness(), (handlers) =>
        handlers
          .SetProjectsFolder({ folder: 'F:/Dev' })
          .pipe(Effect.andThen(handlers.GetProjectsFolder()))
      )

      assert.strictEqual(folder, 'F:/Dev')
    })
  )

  it.effect('reports no projects folder after ClearProjectsFolder', () =>
    Effect.gen(function* () {
      const folder = yield* withHandlers(makeHarness(), (handlers) =>
        handlers
          .SetProjectsFolder({ folder: 'F:/Dev' })
          .pipe(
            Effect.andThen(handlers.ClearProjectsFolder()),
            Effect.andThen(handlers.GetProjectsFolder())
          )
      )

      assert.strictEqual(folder, null)
    })
  )

  it.effect(
    'hands a SubscribePlugin handler the call payload, including its own payload field, unchanged',
    () =>
      Effect.gen(function* () {
        const Ticks = Rpc.make('Ticks', {
          payload: { payload: Schema.Number },
          success: Schema.Number,
          stream: true
        })
        const provided = new Map<string, unknown>()
        const received: Array<unknown> = []
        yield* servePluginCall(
          {
            name: 'example',
            provide: (key: unknown, value: unknown) =>
              Effect.sync(() => void provided.set(String(key), value))
          } as unknown as PluginServices,
          new Set(),
          Ticks,
          (payload: { readonly payload: number }) => {
            received.push({ ...payload })
            return Stream.make(1)
          }
        )
        const harness = makeHarness({
          pluginUse: fakeUse((key) => Option.fromNullishOr(provided.get(key)))
        })

        const values = yield* withHandlers(harness, (handlers) =>
          Stream.runCollect(
            handlers.SubscribePlugin({
              plugin: 'example',
              tag: 'Ticks',
              payload: { payload: 1 }
            }) as Stream.Stream<unknown, unknown>
          )
        )

        assert.deepStrictEqual(received, [{ payload: 1 }])
        assert.deepStrictEqual(values, [1])
      }).pipe(Effect.scoped)
  )
})
