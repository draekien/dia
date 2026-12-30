import type { ListEntry, ListEntryFields } from '@shared/plugin/list-slot'
import { sameEntryKey } from '@shared/plugin/list-slot'
import { Effect, Predicate } from 'effect'
import type { ComponentType } from 'react'
import { PluginBoundary } from '../components/plugin-boundary'
import { type Change, reportFailure } from './slot-contributions'

type AnyEntry = ListEntry<ListEntryFields>

const DRAWN_FIELDS = ['component', 'icon', 'content'] as const

const isComponent = (value: unknown): value is ComponentType<object> =>
  Predicate.isFunction(value) || Predicate.hasProperty(value, '$$typeof')

const guarded = (
  change: Change,
  Changed: ComponentType<object>,
  Previous: unknown
): ComponentType<object> =>
  function ChangedEntryField(props) {
    return (
      <PluginBoundary
        plugin={change.plugin}
        at={change.list}
        resetKey={Changed}
        onFailure={(error) => reportFailure(change, error)}
        fallback={(error) => {
          if (isComponent(Previous)) return <Previous {...props} />
          throw error
        }}
      >
        <Changed {...props} />
      </PluginBoundary>
    )
  }

const guardDrawnFields = (change: Change, before: AnyEntry, after: AnyEntry): AnyEntry => {
  const previous: Record<string, unknown> = { ...before }
  const fields: Record<string, unknown> = { ...after }
  for (const field of DRAWN_FIELDS) {
    const changed = fields[field]
    if (isComponent(changed) && changed !== previous[field]) {
      fields[field] = guarded(change, changed, previous[field])
    }
  }
  return fields as unknown as AnyEntry
}

const applyOne = (change: Change, entry: AnyEntry): AnyEntry | undefined => {
  const details = { plugin: change.plugin, list: change.list, entry: entry.key }
  try {
    const after = change.change(entry)
    if (after === undefined) return undefined
    if (after.id !== entry.id || !sameEntryKey(after.key, entry.key)) {
      Effect.runFork(Effect.logWarning('Kept the key of an entry a plugin gave another', details))
    }
    return guardDrawnFields(change, entry, { ...after, id: entry.id, key: entry.key })
  } catch (error) {
    reportFailure(change, error)
    Effect.runFork(Effect.logError('A plugin failed to change a list entry', { ...details, error }))
    return entry
  }
}

/**
 * `entry` after each of `changes` in turn, or `undefined` once one hides it. Always keeps `entry`'s
 * `key` and `id`. A change that throws is skipped. Where a changed `component`, `icon` or `content`
 * throws while drawing, the value it replaced is drawn; with none to draw, the error reaches the
 * list's owner. Call once per entry and set of changes, so components keep their identity.
 */
export const applyChanges = <E extends ListEntryFields>(
  entry: ListEntry<E>,
  changes: ReadonlyArray<Change>
): ListEntry<E> | undefined => {
  let current: AnyEntry | undefined = entry as AnyEntry
  for (const change of changes) {
    if (current === undefined) return undefined
    current = applyOne(change, current)
  }
  return current as ListEntry<E> | undefined
}
