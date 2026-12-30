import { createStore, type Subscribable, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

/**
 * The keys that move focus between items: ↑ ↓ to the previous and next, Home and End to the ends,
 * ← from a nested item to the item that holds it, and Tab from an item to its action.
 */
export const rovingFocusKeys = {
  next: ['ArrowDown'],
  previous: ['ArrowUp'],
  first: ['Home'],
  last: ['End'],
  parent: ['ArrowLeft'],
  action: ['Tab']
} as const

export type RovingFocusMove = 'next' | 'previous' | 'first' | 'last'

/** Props for one item: a tab stop only while it is the active item. */
export type RovingFocusItemProps = {
  tabIndex: 0 | -1
  'data-roving-value': string
  onFocus: () => void
}

/**
 * What {@link useRovingFocus} returns: the same object on every render. `getActiveValue` returns
 * the active item at the moment it is called; in render, read it through {@link useActiveValue} or
 * {@link useRovingItem}, which render again when it changes.
 */
export type RovingFocus = Subscribable & {
  /** The value of the item that takes Tab, or `null` before the first item mounts. */
  getActiveValue: () => string | null
  /** Props for the element that holds the items. Items of a roving group nested inside it are not its items. */
  getContainerProps: () => {
    ref: (element: HTMLElement | null) => void
    'data-roving-container': ''
  }
  /** Focuses the item with `value` and returns its value, or `null` when no item has it. */
  focus: (value: string) => string | null
  /**
   * Focuses the item `to` names, in document order, and returns its value, or `null` past either
   * end. `next` and `previous` count from the item with `from`, or from the active item.
   */
  move: (to: RovingFocusMove, from?: string) => string | null
  /** Makes the item with `value` take Tab without focusing it, such as when focus is on its action. */
  setActive: (value: string) => void
}

type ItemLifecycle = { mounted: () => void; unmounted: (value: string) => void }

const lifecycles = new WeakMap<RovingFocus, ItemLifecycle>()

function itemsIn(container: HTMLElement | null): ReadonlyArray<HTMLElement> {
  return container === null
    ? []
    : Array.from(container.querySelectorAll<HTMLElement>('[data-roving-value]')).filter(
        (item) => item.closest('[data-roving-container]') === container
      )
}

function focusItem(item: HTMLElement | undefined): string | null {
  item?.focus()
  return item?.dataset.rovingValue ?? null
}

/**
 * Makes a set of items one tab stop: only the active item takes Tab, and `move` focuses another.
 * Spread {@link useRovingItem}'s props on each item. The first item becomes active when it mounts,
 * and again when the active one unmounts; before the items mount, as in server-rendered HTML,
 * every item takes Tab, so each stays reachable without the script. Moving the tab stop renders
 * again only the two items it moves between.
 */
export function useRovingFocus(): RovingFocus {
  const [rovingFocus] = React.useState(() => {
    const store = createStore<string | null>(null)
    let container: HTMLElement | null = null
    const setContainer = (element: HTMLElement | null) => {
      container = element
    }
    function resetToFirst() {
      const items = itemsIn(container)
      const active = store.get()
      if (!items.some((item) => item.dataset.rovingValue === active)) {
        store.set(items[0]?.dataset.rovingValue ?? null)
      }
    }
    const value: RovingFocus = {
      subscribe: store.subscribe,
      getActiveValue: store.get,
      getContainerProps: () => ({ ref: setContainer, 'data-roving-container': '' }),
      focus: (target) =>
        focusItem(itemsIn(container).find((item) => item.dataset.rovingValue === target)),
      move: (to, from = store.get() ?? undefined) => {
        const items = itemsIn(container)
        const index = items.findIndex((item) => item.dataset.rovingValue === from)
        switch (to) {
          case 'next':
            return focusItem(items[index + 1])
          case 'previous':
            return index > 0 ? focusItem(items[index - 1]) : null
          case 'first':
            return focusItem(items[0])
          case 'last':
            return focusItem(items.at(-1))
          default:
            return assertNever(to)
        }
      },
      setActive: (target) => {
        const item = container?.querySelector<HTMLElement>(
          `[data-roving-value="${CSS.escape(target)}"]`
        )
        if (item?.closest('[data-roving-container]') === container) {
          store.set(target)
        }
      }
    }
    lifecycles.set(value, {
      mounted: () => {
        if (store.get() === null) {
          resetToFirst()
        }
      },
      unmounted: (removed) => {
        if (store.get() === removed) {
          resetToFirst()
        }
      }
    })
    return value
  })
  return rovingFocus
}

/** The active item's value, rendering again when it changes. */
export function useActiveValue(rovingFocus: RovingFocus): string | null {
  return useStoreValue(rovingFocus, rovingFocus.getActiveValue)
}

/**
 * Props for the item with `value`: a tab stop while it is the active item, or while no item is
 * active yet. Renders again only when the item becomes or stops being the active one.
 */
export function useRovingItem(rovingFocus: RovingFocus, value: string): RovingFocusItemProps {
  const tabIndex = useStoreValue(rovingFocus, () => {
    const active = rovingFocus.getActiveValue()
    return active === null || active === value ? 0 : -1
  })

  React.useEffect(() => {
    const lifecycle = lifecycles.get(rovingFocus)
    lifecycle?.mounted()
    return () => lifecycle?.unmounted(value)
  }, [rovingFocus, value])

  return {
    tabIndex,
    'data-roving-value': value,
    onFocus: () => rovingFocus.setActive(value)
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled move: ${String(value)}`)
}
