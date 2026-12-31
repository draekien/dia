import type { PluginInfo } from '@shared/plugin/manifest'
import { Effect, Option } from 'effect'
import { Atom } from 'effect/reactivity'

/**
 * The Host's plugin list through `window.dia.plugins`, `undefined` until the first list arrives.
 * It is read when first subscribed to and again whenever the Host reports that a plugin changed
 * state, so plugins appear and settle one at a time while the Host loads them. Refresh it to read
 * the list now; a response that a later read overtook is discarded.
 */
export const pluginListAtom: Atom.Atom<ReadonlyArray<PluginInfo> | undefined> = Atom.readable<
  ReadonlyArray<PluginInfo> | undefined
>((get) => {
  let latestRequest = 0
  let disposed = false
  const read = () => {
    latestRequest += 1
    const request = latestRequest
    void window.dia.plugins.list().then(
      (next) => {
        if (!disposed && request === latestRequest) get.setSelf(next)
      },
      (cause: unknown) =>
        Effect.runFork(Effect.logWarning('Could not read the plugin list', { cause }))
    )
  }
  const unsubscribe = window.dia.plugins.onStatusChanged(read)
  get.addFinalizer(() => {
    disposed = true
    unsubscribe()
  })
  read()
  return Option.getOrUndefined(get.self<ReadonlyArray<PluginInfo>>())
}).pipe(Atom.setIdleTTL(0))
