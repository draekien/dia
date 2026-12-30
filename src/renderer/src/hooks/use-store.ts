import * as React from 'react'

/**
 * Something that tells listeners when its state changes. It has the shape of TanStack Store's
 * atoms and stores, so one of those can be passed wherever this is asked for.
 */
export type Subscribable = {
  subscribe: (listener: () => void) => { unsubscribe: () => void }
}

/** A source that never tells a listener anything, to read in place of a state that is absent. */
export const silentSource: Subscribable = {
  subscribe: () => ({ unsubscribe: () => undefined })
}

/** A value that can be read at any time and tells listeners when it changes. */
export type Store<TValue> = Subscribable & {
  get: () => TValue
}

/** A value for the setter, or a function from the latest value to the next one. */
export type StoreUpdate<TValue> = TValue | ((previous: TValue) => TValue)

/** A store its owner can write. */
export type WritableStore<TValue> = Store<TValue> & {
  set: (next: StoreUpdate<TValue>) => void
}

/** Options for {@link useControllableStore}. */
export type UseControllableStoreOptions<TValue> = {
  /** The controlled value. Pass `undefined` to let the store hold the value. */
  value: TValue | undefined
  /** The value the store holds first when `value` is `undefined`. */
  defaultValue: TValue
  /** Called with every value passed to the setter, whether or not the value is controlled. */
  onChange?: ((value: TValue) => void) | undefined
}

/** `useLayoutEffect` in the browser and `useEffect` on the server, where layout effects warn. */
export const useIsoLayoutEffect: typeof React.useLayoutEffect =
  typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

function isShallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => Object.is(item, b[index]))
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.is(Reflect.get(a, key), Reflect.get(b, key)))
  )
}

function isUpdater<TValue>(next: StoreUpdate<TValue>): next is (previous: TValue) => TValue {
  return typeof next === 'function'
}

/**
 * Makes a store holding `initial`. Setting a value equal to the current one by `Object.is` tells
 * no listener. `TValue` must not itself be a function.
 */
export function createStore<TValue>(initial: TValue): WritableStore<TValue> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next) => {
      const resolved = isUpdater(next) ? next(value) : next
      if (Object.is(resolved, value)) {
        return
      }
      value = resolved
      for (const listener of [...listeners]) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return { unsubscribe: () => listeners.delete(listener) }
    }
  }
}

/**
 * Reads `read()` during render and renders the component again only when its result changes by
 * `Object.is`, so a row that reads whether it is selected renders again only when that changes.
 * Return a primitive or a value the store keeps, never a new object or array.
 */
export function useStoreValue<TValue>(source: Subscribable, read: () => TValue): TValue {
  const subscribe = React.useCallback(
    (listener: () => void) => {
      const subscription = source.subscribe(listener)
      return () => subscription.unsubscribe()
    },
    [source]
  )
  return React.useSyncExternalStore(subscribe, read, read)
}

/**
 * Makes a store the caller can control, and returns the same store on every render. While `value`
 * is `undefined` the store holds the value itself, starting from `defaultValue`; otherwise it
 * takes each new `value` after the render that passes it, and the setter only calls `onChange`. A
 * `value` whose items or fields equal the current ones by `Object.is`, such as an array built in
 * render, tells no listener.
 * Pass the setter a function to update from the latest value, so two updates in one event both
 * apply; once the event ends, an update starts from the controlled value again, so a change the
 * caller did not take is dropped.
 */
export function useControllableStore<TValue>({
  value,
  defaultValue,
  onChange
}: UseControllableStoreOptions<TValue>): WritableStore<TValue> {
  const isControlled = value !== undefined
  const [store] = React.useState(() => createStore(isControlled ? value : defaultValue))
  const latest = React.useRef({ isControlled, onChange, value: store.get() })

  useIsoLayoutEffect(() => {
    latest.current.isControlled = isControlled
    latest.current.onChange = onChange
    if (value !== undefined) {
      latest.current.value = value
      if (!isShallowEqual(store.get(), value)) {
        store.set(value)
      }
    }
  })

  return React.useMemo(
    () => ({
      get: store.get,
      subscribe: store.subscribe,
      set: (next) => {
        const resolved = isUpdater(next) ? next(latest.current.value) : next
        latest.current.value = resolved
        if (latest.current.isControlled) {
          queueMicrotask(() => {
            latest.current.value = store.get()
          })
        } else {
          store.set(resolved)
        }
        latest.current.onChange?.(resolved)
      }
    }),
    [store]
  )
}
