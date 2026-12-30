import type { ListEntry, ListEntryFields, ListEntryKey } from '@shared/plugin/list-slot'
import { errorMessage } from '@shared/plugin/plugin-registry'
import { Effect, Order, type Scope } from 'effect'
import { type ComponentType, type ReactNode, useCallback, useSyncExternalStore } from 'react'

/** A component a plugin draws in slot `slot`. */
export interface Fill {
  readonly _tag: 'Fill'
  readonly plugin: string
  readonly slot: string
  readonly priority: number
  readonly component: ComponentType<object>
}

/** A component a plugin draws around the content of slot `slot`. */
export interface Wrap {
  readonly _tag: 'Wrap'
  readonly plugin: string
  readonly slot: string
  readonly order: number
  readonly component: ComponentType<{ readonly children: ReactNode }>
}

/** A function a plugin applies to entry `entry` of list `list`. */
export interface Change {
  readonly _tag: 'Change'
  readonly plugin: string
  readonly list: string
  readonly entry: ListEntryKey
  readonly order: number
  readonly change: (entry: ListEntry<ListEntryFields>) => ListEntry<ListEntryFields> | undefined
}

/** One thing a plugin does to a slot or a list another plugin owns. */
export type Contribution = Fill | Wrap | Change

/** What to draw in a slot: `fillers` best first, `wrappers` outermost first. */
export interface SlotDrawing {
  readonly fillers: ReadonlyArray<Fill>
  readonly wrappers: ReadonlyArray<Wrap>
}

/** The contribution draws, or would while its slot is on screen. */
export interface Drawn {
  readonly _tag: 'Drawn'
}

/** The contribution threw at least once since its plugin loaded; `message` is the last error. */
export interface Failed {
  readonly _tag: 'Failed'
  readonly message: string
}

/**
 * One fill, wrap or change a loaded plugin makes, with its state. `hides` is the plugin whose
 * filler would be drawn without this one; `Behind` names the plugin whose filler is drawn instead.
 */
export type SlotContribution = { readonly plugin: string } & (
  | {
      readonly _tag: 'Fill'
      readonly slot: string
      readonly state:
        | (Drawn & { readonly hides: string | undefined })
        | (Failed & { readonly hides: string | undefined })
        | { readonly _tag: 'Behind'; readonly plugin: string }
    }
  | { readonly _tag: 'Wrap'; readonly slot: string; readonly state: Drawn | Failed }
  | {
      readonly _tag: 'Change'
      readonly list: string
      readonly entry: ListEntryKey
      readonly state: Drawn | Failed
    }
)

type Listener = () => void

let shippedPlugins: ReadonlySet<string> = new Set()
let originalUi = false
let contributions: ReadonlyArray<Contribution> = []
let described: ReadonlyArray<SlotContribution> | undefined
const failures = new Map<Contribution, string>()
const drawings = new Map<string, SlotDrawing>()
const placeListeners = new Map<string, Set<Listener>>()
const describedListeners = new Set<Listener>()
const originalUiListeners = new Set<Listener>()

const notify = (listeners: Iterable<Listener>): void => {
  for (const listener of [...listeners]) listener()
}

const placeOf = (contribution: Contribution): string =>
  contribution._tag === 'Change' ? contribution.list : contribution.slot

const describeAgain = (): void => {
  described = undefined
  notify(describedListeners)
}

const refresh = (place: string): void => {
  drawings.delete(place)
  notify(placeListeners.get(place) ?? [])
  describeAgain()
}

/** Names the plugins dia ships. Call before the renderer's plugins start. */
export const setShippedPlugins = (names: Iterable<string>): void => {
  shippedPlugins = new Set(names)
}

/** Whether dia ships `plugin`, as given to {@link setShippedPlugins}. */
export const isShippedPlugin = (plugin: string): boolean => shippedPlugins.has(plugin)

/** Whether what `plugin` contributes may be drawn: always, unless the original UI is shown and dia does not ship `plugin`. */
export const mayDraw = (plugin: string): boolean => !originalUi || shippedPlugins.has(plugin)

/** Whether the window shows only what the plugins dia ships contribute. */
export const isOriginalUi = (): boolean => originalUi

/**
 * Shows (`true`) or stops showing (`false`) dia's original UI, in which nothing contributed by a
 * plugin dia does not ship is drawn. Lasts until it is called again or the window reloads.
 */
export const showOriginalUi = (shown: boolean): void => {
  if (shown === originalUi) return
  originalUi = shown
  drawings.clear()
  notify(originalUiListeners)
  for (const listeners of [...placeListeners.values()]) notify(listeners)
}

/** Calls `listener` each time the original UI is shown or left. Returns the function that stops it. */
export const followOriginalUi = (listener: Listener): (() => void) => {
  originalUiListeners.add(listener)
  return () => originalUiListeners.delete(listener)
}

/** Whether the original UI is shown. Re-renders when that changes. */
export const useOriginalUi = (): boolean => useSyncExternalStore(followOriginalUi, isOriginalUi)

/** Calls `listener` each time what is contributed to slot or list `place`, or may be drawn there, changes. Returns the function that stops it. */
export const followPlace = (place: string, listener: Listener): (() => void) => {
  const listeners = placeListeners.get(place) ?? new Set()
  placeListeners.set(place, listeners)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) placeListeners.delete(place)
  }
}

/** Makes `contribution` until the surrounding scope closes. */
export const contribute = (contribution: Contribution): Effect.Effect<void, never, Scope.Scope> => {
  const place = placeOf(contribution)
  const details = { contribution: contribution._tag, place, plugin: contribution.plugin }
  return Effect.acquireRelease(
    Effect.sync(() => {
      contributions = [...contributions, contribution]
      refresh(place)
    }).pipe(Effect.andThen(Effect.logDebug('Added a slot contribution', details))),
    () =>
      Effect.sync(() => {
        contributions = contributions.filter((each) => each !== contribution)
        failures.delete(contribution)
        refresh(place)
      }).pipe(Effect.andThen(Effect.logDebug('Removed a slot contribution', details)))
  )
}

/** Records that `contribution` threw `error`, for {@link useSlotContributions}. */
export const reportFailure = (contribution: Contribution, error: unknown): void => {
  const message = errorMessage(error)
  if (!contributions.includes(contribution) || failures.get(contribution) === message) return
  failures.set(contribution, message)
  describeAgain()
}

const byPriority: Order.Order<Fill> = Order.combineAll([
  Order.mapInput(Order.flip(Order.Number), (fill: Fill) => fill.priority),
  Order.mapInput(Order.Boolean, (fill: Fill) => isShippedPlugin(fill.plugin)),
  Order.mapInput(Order.String, (fill: Fill) => fill.plugin)
])

const byOrder: Order.Order<Wrap | Change> = Order.combineAll([
  Order.mapInput(Order.Number, (each: Wrap | Change) => each.order),
  Order.mapInput(Order.String, (each: Wrap | Change) => each.plugin)
])

const fillsOf = (slot: string): ReadonlyArray<Fill> =>
  contributions
    .filter((each): each is Fill => each._tag === 'Fill' && each.slot === slot)
    .reverse()
    .sort(byPriority)

const wrapsOf = (slot: string): ReadonlyArray<Wrap> =>
  contributions
    .filter((each): each is Wrap => each._tag === 'Wrap' && each.slot === slot)
    .sort(byOrder)

const drawingOf = (slot: string): SlotDrawing => {
  const current = drawings.get(slot)
  if (current !== undefined) return current
  const drawing: SlotDrawing = {
    fillers: fillsOf(slot).filter((fill) => mayDraw(fill.plugin)),
    wrappers: wrapsOf(slot).filter((wrap) => mayDraw(wrap.plugin))
  }
  drawings.set(slot, drawing)
  return drawing
}

/** What to draw in the slot named `slot`. Re-renders when that changes. */
export const useSlotDrawing = (slot: string): SlotDrawing =>
  useSyncExternalStore(
    useCallback((listener) => followPlace(slot, listener), [slot]),
    () => drawingOf(slot)
  )

/** The changes that may be applied to the entries of `list`, in the order to apply them. */
export const changesOf = (list: string): ReadonlyArray<Change> =>
  contributions
    .filter(
      (each): each is Change => each._tag === 'Change' && each.list === list && mayDraw(each.plugin)
    )
    .sort(byOrder)

const drawnState = (contribution: Contribution): Drawn | Failed => {
  const message = failures.get(contribution)
  return message === undefined ? { _tag: 'Drawn' } : { _tag: 'Failed', message }
}

const describeFill = (fill: Fill): SlotContribution => {
  const { plugin, slot } = fill
  const fills = fillsOf(slot)
  const [first] = fills
  if (first !== undefined && first !== fill) {
    return { _tag: 'Fill', plugin, slot, state: { _tag: 'Behind', plugin: first.plugin } }
  }
  const hides = fills.find((other) => other.plugin !== plugin)?.plugin
  return { _tag: 'Fill', plugin, slot, state: { ...drawnState(fill), hides } }
}

const describe = (contribution: Contribution): SlotContribution => {
  const { plugin } = contribution
  switch (contribution._tag) {
    case 'Fill':
      return describeFill(contribution)
    case 'Wrap':
      return { _tag: 'Wrap', plugin, slot: contribution.slot, state: drawnState(contribution) }
    case 'Change': {
      const { list, entry } = contribution
      return { _tag: 'Change', plugin, list, entry, state: drawnState(contribution) }
    }
  }
}

const followDescribed = (listener: Listener): (() => void) => {
  describedListeners.add(listener)
  return () => describedListeners.delete(listener)
}

const describedNow = (): ReadonlyArray<SlotContribution> => {
  described ??= contributions.map(describe)
  return described
}

/**
 * Every fill, wrap and change the loaded plugins make, in the order they were made. The original UI
 * does not alter the list. Re-renders when a contribution is made, released or fails.
 */
export const useSlotContributions = (): ReadonlyArray<SlotContribution> =>
  useSyncExternalStore(followDescribed, describedNow)
