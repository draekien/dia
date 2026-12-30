import type {
  PluginServices,
  ServiceKeyTakenError,
  WhenProvidedRefusedError
} from '@shared/plugin/api'
import type {
  ListEntry,
  ListEntryFields,
  ListEntryKey,
  ListSlot,
  ListSlotService
} from '@shared/plugin/list-slot'
import { sameEntryKey } from '@shared/plugin/list-slot'
import { Effect, Order, type Scope } from 'effect'
import { useSyncExternalStore } from 'react'
import { applyChanges } from './changed-entry'
import { type Change, changesOf, contribute, followPlace, mayDraw } from './slot-contributions'
import { useProvided } from './slots'

interface ChangedEntry<E extends ListEntryFields> {
  readonly changes: ReadonlyArray<Change>
  readonly result: ListEntry<E> | undefined
}

interface ListInternals<E extends ListEntryFields> {
  readonly name: string
  readonly onRemove: (entry: ListEntry<E>) => Effect.Effect<void>
  readonly listeners: Set<() => void>
  readonly subscribe: (listener: () => void) => () => void
  readonly changed: WeakMap<ListEntry<E>, ChangedEntry<E>>
  added: ReadonlyArray<ListEntry<E>>
  listed: ReadonlyArray<ListEntry<E>>
}

const EMPTY: ReadonlyArray<never> = []
const internals = new WeakMap<object, unknown>()

const internalsOf = <E extends ListEntryFields>(
  service: ListSlotService<E>
): ListInternals<E> | undefined => internals.get(service) as ListInternals<E> | undefined

const byPosition: Order.Order<ListEntry<ListEntryFields>> = Order.combineAll([
  Order.mapInput(Order.Number, (entry: ListEntry<ListEntryFields>) => entry.order),
  Order.mapInput(Order.String, (entry: ListEntry<ListEntryFields>) => entry.key.plugin),
  Order.mapInput(Order.String, (entry: ListEntry<ListEntryFields>) => entry.key.id)
])

const sameChanges = (a: ReadonlyArray<Change>, b: ReadonlyArray<Change>): boolean =>
  a.length === b.length && a.every((change, index) => change === b[index])

const changedEntry = <E extends ListEntryFields>(
  list: ListInternals<E>,
  entry: ListEntry<E>,
  changes: ReadonlyArray<Change>
): ListEntry<E> | undefined => {
  const own = changes.filter((change) => sameEntryKey(change.entry, entry.key))
  const known = list.changed.get(entry)
  if (known !== undefined && sameChanges(known.changes, own)) return known.result
  const result = applyChanges(entry, own)
  list.changed.set(entry, { changes: own, result })
  return result
}

const relist = <E extends ListEntryFields>(
  list: ListInternals<E>,
  added: ReadonlyArray<ListEntry<E>>
): ReadonlyArray<ListEntry<E>> => {
  const before = list.listed
  const changes = changesOf(list.name)
  list.added = added
  list.listed = added
    .filter((entry) => mayDraw(entry.key.plugin))
    .map((entry) => changedEntry(list, entry, changes))
    .filter((entry) => entry !== undefined)
    .sort(byPosition)
  for (const listener of list.listeners) listener()
  return before.filter((gone) => !list.listed.some((entry) => sameEntryKey(entry.key, gone.key)))
}

const tellOwner = <E extends ListEntryFields>(
  list: ListInternals<E>,
  gone: ReadonlyArray<ListEntry<E>>
) => Effect.forEach(gone, list.onRemove, { discard: true })

const put = <E extends ListEntryFields>(list: ListInternals<E>, entry: ListEntry<E>) =>
  Effect.gen(function* () {
    const others = list.added.filter((existing) => !sameEntryKey(existing.key, entry.key))
    const replaces = others.length < list.added.length
    const gone = relist(list, [...others, entry])
    yield* Effect.logDebug(replaces ? 'Replaced a list entry' : 'Added a list entry', {
      slot: list.name,
      plugin: entry.key.plugin,
      id: entry.key.id
    })
    yield* tellOwner(list, gone)
  })

const release = <E extends ListEntryFields>(list: ListInternals<E>, entry: ListEntry<E>) =>
  Effect.gen(function* () {
    if (!list.added.includes(entry)) return
    const gone = relist(
      list,
      list.added.filter((existing) => existing !== entry)
    )
    yield* Effect.logDebug('Removed a list entry', {
      slot: list.name,
      plugin: entry.key.plugin,
      id: entry.key.id
    })
    yield* tellOwner(list, gone)
  })

const add = <E extends ListEntryFields>(
  service: ListSlotService<E>,
  plugin: string,
  fields: E
): Effect.Effect<void, never, Scope.Scope> => {
  const list = internalsOf(service)
  if (list === undefined) {
    return Effect.logError('A list slot service has no internals', { plugin, id: fields.id })
  }
  const entry: ListEntry<E> = { ...fields, key: { plugin, id: fields.id } }
  return Effect.acquireRelease(put(list, entry), () => release(list, entry))
}

/**
 * Provides list slot `slot` for the lifetime of the plugin's scope; the list starts empty and is
 * discarded when the scope closes. `onRemove` runs after an entry stops being listed while the list
 * is declared: its contributor's scope closed, including when the owner itself closes or reloads,
 * because contributors close before their provider, or a `changeEntry` or the original UI hides it.
 * It does not run when an entry is replaced.
 * Fails with {@link ServiceKeyTakenError} when another plugin declares the same slot.
 */
export const declareList = <E extends ListEntryFields>(
  ctx: PluginServices,
  slot: ListSlot<E>,
  options?: { readonly onRemove?: (entry: ListEntry<E>) => Effect.Effect<void> }
): Effect.Effect<void, ServiceKeyTakenError, Scope.Scope> =>
  Effect.gen(function* () {
    const service: ListSlotService<E> = { _tag: 'ListSlotService' }
    const listeners = new Set<() => void>()
    const list: ListInternals<E> = {
      name: slot.name,
      onRemove: options?.onRemove ?? (() => Effect.void),
      listeners,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      changed: new WeakMap(),
      added: EMPTY,
      listed: EMPTY
    }
    internals.set(service, list)
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        followPlace(slot.name, () => {
          Effect.runFork(tellOwner(list, relist(list, list.added)))
        })
      ),
      (stop) => Effect.sync(stop)
    )
    yield* ctx.provide(slot, service)
    yield* Effect.logDebug('Declared a list slot', { slot: slot.name, plugin: ctx.name })
  })

/**
 * Adds `entry` to `slot` while both this plugin's scope and the slot's declaration are open. When
 * the owner closes, the entry is released; when the owner declares the slot again, the entry is
 * added again. Adding the same `id` again from the same plugin replaces the entry. Needs no
 * `inject` in plugin.json.
 */
export const addEntry = <E extends ListEntryFields>(
  ctx: PluginServices,
  slot: ListSlot<E>,
  entry: NoInfer<E>
): Effect.Effect<void, WhenProvidedRefusedError, Scope.Scope> =>
  ctx.whenProvided([slot], (services) => add(services[slot.name], ctx.name, entry))

/**
 * Changes entry `entry` of `slot`, which any plugin added, until the surrounding scope closes.
 * `change` receives the entry and returns the one to list in its place, or `undefined` to hide it;
 * the entry's `key` and `id` stay the same. Nothing happens while the entry is not there. Several
 * changes to one entry apply from the lowest `order` (0 by default) up, each to the previous
 * result. A `change` that throws leaves the entry as it was, and a changed `component`, `icon` or
 * `content` that throws while drawing is replaced by the previous one.
 */
export const changeEntry = <E extends ListEntryFields>(
  ctx: PluginServices,
  slot: ListSlot<E>,
  entry: ListEntryKey,
  change: (entry: ListEntry<E>) => ListEntry<E> | undefined,
  options?: { readonly order?: number }
): Effect.Effect<void, never, Scope.Scope> =>
  contribute({
    _tag: 'Change',
    plugin: ctx.name,
    list: slot.name,
    entry,
    order: options?.order ?? 0,
    change: change as Change['change']
  })

const noListeners = (): (() => void) => () => {}

/**
 * The entries of `slot` with every `changeEntry` applied, ordered by `order`, ties by plugin name
 * then `id`; empty while no plugin declares it. Re-renders when an entry is added, replaced, changed
 * or removed, and when the slot is declared or withdrawn. Pass a key that stays the same between renders.
 */
export function useList<E extends ListEntryFields>(slot: ListSlot<E>): ReadonlyArray<ListEntry<E>> {
  const service = useProvided(slot)
  const list = service === undefined ? undefined : internalsOf(service)
  return useSyncExternalStore(list?.subscribe ?? noListeners, () => list?.listed ?? EMPTY)
}
