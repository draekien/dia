import { type Subscribable, useControllableStore, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

/** The keys the design rules give peek: Space toggles it on the focused item, Esc closes it. */
export const peekKeys = {
  toggle: ['Space'],
  close: ['Escape']
} as const

/** Options for {@link usePeek}. */
export type UsePeekOptions = {
  /** Pass with `onPeekValueChange` to control which value is peeked. */
  peekValue?: string | null | undefined
  defaultPeekValue?: string | null | undefined
  onPeekValueChange?: ((value: string | null) => void) | undefined
}

/** Props for the control that toggles peek on one value. */
export type PeekTriggerProps = {
  'aria-expanded': boolean
  onClick: () => void
}

/**
 * What {@link usePeek} returns: the same object on every render. Its reads return the peeked
 * value at the moment they are called, so call them in handlers; in render, read it through
 * {@link usePeekValue}, {@link useIsPeeked} or {@link usePeekTrigger}, which render again when it
 * changes.
 */
export type Peek = Subscribable & {
  /** The peeked value, or `null` while peek is closed. */
  getPeekValue: () => string | null
  isPeeked: (value: string) => boolean
  open: (value: string) => void
  close: () => void
  toggle: (value: string) => void
  /** Moves an open peek to `value`, such as when focus moves to another item; does nothing while peek is closed. */
  follow: (value: string) => void
}

/**
 * Holds the one value whose preview is open, so a click can still open the item's own page. A
 * change renders again only the components that read a value it changed.
 */
export function usePeek({
  peekValue,
  defaultPeekValue = null,
  onPeekValueChange
}: UsePeekOptions = {}): Peek {
  const store = useControllableStore<string | null>({
    value: peekValue,
    defaultValue: defaultPeekValue,
    onChange: onPeekValueChange
  })

  return React.useMemo(
    () => ({
      subscribe: store.subscribe,
      getPeekValue: store.get,
      isPeeked: (value) => store.get() === value,
      open: (value) => store.set(value),
      close: () => store.set(null),
      toggle: (value) => store.set((previous) => (previous === value ? null : value)),
      follow: (value) => {
        const current = store.get()
        if (current !== null && current !== value) {
          store.set(value)
        }
      }
    }),
    [store]
  )
}

/** The peeked value, or `null` while peek is closed, rendering again when it changes. */
export function usePeekValue(peek: Pick<Peek, 'subscribe' | 'getPeekValue'>): string | null {
  return useStoreValue(peek, peek.getPeekValue)
}

/** Whether `value` is peeked, rendering again only when that changes. */
export function useIsPeeked(peek: Pick<Peek, 'subscribe' | 'isPeeked'>, value: string): boolean {
  return useStoreValue(peek, () => peek.isPeeked(value))
}

/** Props for the control that toggles peek on `value`, rendering again only when that changes. */
export function usePeekTrigger(
  peek: Pick<Peek, 'subscribe' | 'isPeeked' | 'toggle'>,
  value: string
): PeekTriggerProps {
  return {
    'aria-expanded': useIsPeeked(peek, value),
    onClick: () => peek.toggle(value)
  }
}
