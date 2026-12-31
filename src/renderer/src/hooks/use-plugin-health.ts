import type { PluginInfo, PluginStatus } from '@shared/plugin/manifest'
import { Effect, Fiber, Stream } from 'effect'
import { useEffect, useState } from 'react'
import { currentPluginRegistry } from '../lib/slots'

/** What {@link usePluginHealth} reports. */
export type PluginHealth =
  | { readonly state: 'starting' }
  | { readonly state: 'ready' }
  | { readonly state: 'failed'; readonly message: string; readonly retry: () => void }

type Entry = { readonly status: PluginStatus | undefined } | undefined

const NOT_LOADED = 'Not loaded'

const messageOf = (status: PluginStatus | undefined): string | undefined => {
  switch (status?._tag) {
    case 'Loaded':
      return undefined
    case 'Failed':
    case 'RestartRequired':
      return status.message
    case 'Waiting':
      return `Waiting for ${status.missing.join(', ')}`
    default:
      return NOT_LOADED
  }
}

const entryNamed = (plugins: ReadonlyArray<PluginInfo>, name: string): Entry => ({
  status: plugins.find((plugin) => plugin.name === name)?.status
})

const warn = (message: string, annotations: Record<string, unknown>) =>
  Effect.runSync(Effect.logWarning(message, annotations))

function useHostEntry(name: string): Entry {
  const [entry, setEntry] = useState<Entry>(undefined)
  useEffect(() => {
    let latest = 0
    const read = () => {
      latest += 1
      const request = latest
      window.dia.plugins.list().then(
        (plugins) => {
          if (request === latest) setEntry(entryNamed(plugins, name))
        },
        (cause: unknown) => warn('Could not read the Host plugin list', { plugin: name, cause })
      )
    }
    const stop = window.dia.plugins.onStatusChanged((event) => {
      if (event.name === name) read()
    })
    read()
    return () => {
      latest += 1
      stop()
    }
  }, [name])
  return entry
}

function useRendererEntry(name: string): Entry {
  const [entry, setEntry] = useState<Entry>(undefined)
  useEffect(() => {
    const registry = currentPluginRegistry()
    if (registry === undefined) return
    const read = registry
      .list()
      .pipe(Effect.flatMap((plugins) => Effect.sync(() => setEntry(entryNamed(plugins, name)))))
    const follower = Effect.runFork(
      registry.statusChanges.pipe(
        Stream.filter((changed) => changed === name),
        Stream.runForEach(() => read)
      )
    )
    Effect.runFork(read)
    return () => {
      Effect.runFork(Fiber.interrupt(follower))
    }
  }, [name])
  return entry
}

const loadBoth = (name: string): void => {
  Effect.runSync(Effect.logInfo('Loading a plugin again', { plugin: name }))
  window.dia.plugins.load(name).then(
    () => {
      const registry = currentPluginRegistry()
      if (registry !== undefined) Effect.runFork(registry.load(name))
    },
    (cause: unknown) => warn('Could not load the plugin again', { plugin: name, cause })
  )
}

/**
 * Whether plugin `name` can supply what it provides. It is `starting` until both of its entries
 * settled, and `failed`, with the message to show, when either entry failed, waits for another
 * plugin, needs a restart or is not loaded. `retry` loads both entries again.
 */
export function usePluginHealth(name: string): PluginHealth {
  const host = useHostEntry(name)
  const renderer = useRendererEntry(name)
  if (host === undefined || renderer === undefined) return { state: 'starting' }
  if (host.status?._tag === 'Loading' || renderer.status?._tag === 'Loading') {
    return { state: 'starting' }
  }
  const message = messageOf(host.status) ?? messageOf(renderer.status)
  if (message === undefined) return { state: 'ready' }
  return { state: 'failed', message, retry: () => loadBoth(name) }
}
