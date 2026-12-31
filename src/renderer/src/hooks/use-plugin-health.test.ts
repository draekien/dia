// @vitest-environment jsdom
// @effect-diagnostics asyncFunction:off -- the fake stands in for the Promise-based window.dia bridge.
import type { PluginServices, PluginSetup } from '@shared/plugin/api'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry, type PluginRegistry } from '@shared/plugin/plugin-registry'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { Data, Deferred, Effect, Exit, Option, Scope, Stream } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../lib/renderer-registry.fake'
import { usePluginHealth } from './use-plugin-health'

const NAME = 'sample-plugin'

const manifest: PluginManifest = {
  name: NAME,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  renderer: 'renderer.ts',
  load: 'eager'
}

class SetupFailed extends Data.TaggedError('SetupFailed')<{ readonly message: string }> {}

const scopes: Array<Scope.Closeable> = []

const succeeds: PluginSetup<PluginServices> = () => Effect.void

const failsOnce = (message: string): PluginSetup<PluginServices> => {
  let attempts = 0
  return () =>
    Effect.suspend(() => {
      attempts += 1
      return attempts === 1 ? Effect.fail(new SetupFailed({ message })) : Effect.void
    })
}

const startHost = async (setup: PluginSetup<PluginServices>): Promise<PluginRegistry> => {
  const scope = Effect.runSync(Scope.make())
  scopes.push(scope)
  const host = await Effect.runPromise(
    makePluginRegistry<PluginServices>({
      catalog: {
        names: () => Effect.succeed([NAME]),
        resolve: () => Effect.succeed(Option.some({ root: NAME, origin: 'default' as const }))
      },
      loader: {
        peek: () => Effect.succeed(manifest),
        load: (_name, _root, use) =>
          use({ manifest, resolveSetup: Effect.succeed(Option.some(setup)), importers: [] })
      },
      extend: (services) => Effect.succeed(services)
    }).pipe(Scope.provide(scope))
  )
  const listeners = new Set<(event: { name: string }) => void>()
  Effect.runFork(
    host.statusChanges.pipe(
      Stream.runForEach((name) =>
        Effect.sync(() => {
          for (const listener of listeners) listener({ name })
        })
      ),
      Effect.forkIn(scope)
    )
  )
  Object.assign(window, {
    dia: {
      plugins: {
        list: () => Effect.runPromise(host.list()),
        load: (name: string) => Effect.runPromise(host.load(name)),
        onStatusChanged: (listener: (event: { name: string }) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
      }
    }
  })
  return host
}

const start = async (
  hostSetup: PluginSetup<PluginServices>,
  rendererSetup: PluginSetup<PluginServices>
) => {
  const host = await startHost(hostSetup)
  await Effect.runPromise(host.start())
  await startRendererRegistry({ [NAME]: rendererSetup })
  return renderHook(() => usePluginHealth(NAME))
}

afterEach(async () => {
  cleanup()
  await startRendererRegistry({})
  await Effect.runPromise(
    Effect.forEach(scopes.splice(0), (scope) => Scope.close(scope, Exit.void))
  )
  Reflect.deleteProperty(window, 'dia')
})

describe('usePluginHealth', () => {
  it('is ready once both entries loaded', async () => {
    const { result } = await start(succeeds, succeeds)

    await waitFor(() => expect(result.current).toEqual({ state: 'ready' }))
  })

  it('is failed with the reason when the Host entry fails in setup', async () => {
    const { result } = await start(failsOnce('host broke'), succeeds)

    await waitFor(() =>
      expect(result.current).toMatchObject({ state: 'failed', message: 'host broke' })
    )
  })

  it('is failed with the reason when the renderer entry fails in setup', async () => {
    const { result } = await start(succeeds, failsOnce('renderer broke'))

    await waitFor(() =>
      expect(result.current).toMatchObject({ state: 'failed', message: 'renderer broke' })
    )
  })

  it('is failed when no plugin has the name', async () => {
    await startHost(succeeds)
    await startRendererRegistry({})
    const { result } = renderHook(() => usePluginHealth('absent-plugin'))

    await waitFor(() =>
      expect(result.current).toMatchObject({ state: 'failed', message: 'Not loaded' })
    )
  })

  it('is starting until the renderer entry settles', async () => {
    const host = await startHost(succeeds)
    await Effect.runPromise(host.start())
    const gate = Effect.runSync(Deferred.make<void>())
    const starting = startRendererRegistry({ [NAME]: () => Deferred.await(gate) })
    const { result } = await act(async () => renderHook(() => usePluginHealth(NAME)))

    expect(result.current).toEqual({ state: 'starting' })

    await act(async () => {
      await Effect.runPromise(Deferred.succeed(gate, undefined))
      await starting
    })
    const rendered = renderHook(() => usePluginHealth(NAME))
    await waitFor(() => expect(rendered.result.current).toEqual({ state: 'ready' }))
  })

  it('loads both entries again on retry', async () => {
    const { result } = await start(failsOnce('host broke'), failsOnce('renderer broke'))
    await waitFor(() => expect(result.current.state).toBe('failed'))

    act(() => {
      if (result.current.state === 'failed') result.current.retry()
    })

    await waitFor(() => expect(result.current).toEqual({ state: 'ready' }))
  })
})
