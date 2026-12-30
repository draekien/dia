import { type Subscribable, useControllableStore, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

/** The keys that expand and collapse a group: → expands, ← collapses, Enter or Space toggles. */
export const expansionKeys = {
  expand: ['ArrowRight'],
  collapse: ['ArrowLeft'],
  toggle: ['Enter', 'Space']
} as const

/** Options for {@link useExpansion}. */
export type UseExpansionOptions = {
  /** Pass with `onExpandedValuesChange` to control which values are expanded. */
  expandedValues?: ReadonlyArray<string> | undefined
  defaultExpandedValues?: ReadonlyArray<string> | undefined
  onExpandedValuesChange?: ((values: ReadonlyArray<string>) => void) | undefined
}

/** Props for the control that expands one value. */
export type ExpansionTriggerProps = {
  'aria-expanded': boolean
  onClick: () => void
}

/**
 * What {@link useExpansion} returns: the same object on every render. Its reads return what is
 * expanded at the moment they are called, so call them in handlers; in render, read it through
 * {@link useIsExpanded} or {@link useExpansionTrigger}, which render again when it changes.
 */
export type Expansion = Subscribable & {
  getExpandedValues: () => ReadonlyArray<string>
  isExpanded: (value: string) => boolean
  setExpanded: (value: string, isExpanded: boolean) => void
  toggle: (value: string) => void
}

/**
 * Holds which groups, rows or sections are expanded. A change renders again only the components
 * that read a value it changed.
 */
export function useExpansion({
  expandedValues,
  defaultExpandedValues = [],
  onExpandedValuesChange
}: UseExpansionOptions = {}): Expansion {
  const store = useControllableStore({
    value: expandedValues,
    defaultValue: defaultExpandedValues,
    onChange: onExpandedValuesChange
  })

  return React.useMemo(() => {
    let cached: { values: ReadonlyArray<string>; set: ReadonlySet<string> } | null = null
    function isExpanded(value: string): boolean {
      const values = store.get()
      if (cached?.values !== values) {
        cached = { values, set: new Set(values) }
      }
      return cached.set.has(value)
    }
    return {
      subscribe: store.subscribe,
      getExpandedValues: store.get,
      isExpanded,
      setExpanded: (value, expand) => {
        if (isExpanded(value) === expand) {
          return
        }
        store.set((previous) =>
          expand
            ? [...previous.filter((expanded) => expanded !== value), value]
            : previous.filter((expanded) => expanded !== value)
        )
      },
      toggle: (value) =>
        store.set((previous) =>
          previous.includes(value)
            ? previous.filter((expanded) => expanded !== value)
            : [...previous, value]
        )
    }
  }, [store])
}

/** Whether `value` is expanded, rendering again only when that changes. */
export function useIsExpanded(
  expansion: Pick<Expansion, 'subscribe' | 'isExpanded'>,
  value: string
): boolean {
  return useStoreValue(expansion, () => expansion.isExpanded(value))
}

/** Props for the control that expands `value`, rendering again only when `value` expands or collapses. */
export function useExpansionTrigger(
  expansion: Pick<Expansion, 'subscribe' | 'isExpanded' | 'toggle'>,
  value: string
): ExpansionTriggerProps {
  return {
    'aria-expanded': useIsExpanded(expansion, value),
    onClick: () => expansion.toggle(value)
  }
}
