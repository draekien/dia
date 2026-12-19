import { useAtomValue } from '@effect/atom-react'
import type { PaneId } from '@shared/domain/pane'
import type { ListEntry } from '@shared/plugin/list-slot'
import { Effect, Option, Schema } from 'effect'
import type { NonEmptyReadonlyArray } from 'effect/Array'
import { Atom } from 'effect/reactivity'
import { type ComponentType, useEffect } from 'react'
import { appRegistry } from './workspace-atoms'

/**
 * A row of the chat plugin's rail row list as the rail reads it, with its list key. `category`
 * names the card the row joins; `name` labels its checkbox in Settings; `component` draws zero or
 * more `RailFact`s for the visible pane, or renders `null`.
 */
export type RailRowView = ListEntry<{
  readonly id: string
  readonly order: number
  readonly category: string
  readonly name: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}>

/**
 * One card of the session rail: `key` identifies the category, `title` is the card heading, and
 * `rows` are the card's rows in order.
 */
export interface RailCategory {
  readonly key: string
  readonly title: string
  readonly rows: NonEmptyReadonlyArray<RailRowView>
}

/** The app-wide key of `row`, `<plugin>.<id>`, under which the user's choice to hide it is saved. */
export const railRowKey = (row: RailRowView): string => `${row.key.plugin}.${row.key.id}`

const categoryKeyOf = (category: string): string => category.trim().toLowerCase()

/**
 * Groups `rows`, given in list order, into the rail's cards. Rows whose categories are equal
 * ignoring case and surrounding spaces share one card. Cards are in the order of their first row,
 * which also gives the card its title. A row whose category is blank is left out; see
 * {@link unplacedRailRows}.
 */
export const groupRailRows = (rows: ReadonlyArray<RailRowView>): ReadonlyArray<RailCategory> => {
  const groups = new Map<string, { first: RailRowView; rest: Array<RailRowView> }>()
  for (const row of rows) {
    const key = categoryKeyOf(row.category)
    if (key === '') continue
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { first: row, rest: [] })
    else group.rest.push(row)
  }
  return [...groups].map(([key, { first, rest }]) => ({
    key,
    title: first.category.trim(),
    rows: [first, ...rest]
  }))
}

/** The rows of `rows` that {@link groupRailRows} leaves out because their category is blank. */
export const unplacedRailRows = (rows: ReadonlyArray<RailRowView>): ReadonlyArray<RailRowView> =>
  rows.filter((row) => categoryKeyOf(row.category) === '')

const OPEN_KEY = 'dia.rail.open'
const HIDDEN_KEY = 'dia.rail.hiddenParts'
const CARD_WIDTH = 288
const CARD_GAP = 16
const RAIL_SPACE = CARD_WIDTH + 2 * CARD_GAP

const log = (message: string, annotations?: Record<string, unknown>): void =>
  Effect.runSync(Effect.logDebug(message, annotations))

const RailHidden = Schema.Struct({
  categories: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.String)
})
type RailHidden = typeof RailHidden.Type

const NOTHING_HIDDEN: RailHidden = { categories: [], rows: [] }

const decodeHidden = Schema.decodeUnknownOption(Schema.fromJsonString(RailHidden))

const chosenOpenAtom = Atom.make<boolean | null>(null).pipe(Atom.keepAlive)

/** Whether the user wants the cards shown while they fit. Set it to change and persist it. */
export const railOpenAtom = Atom.writable(
  (get): boolean => get(chosenOpenAtom) ?? localStorage.getItem(OPEN_KEY) !== '0',
  (ctx, open: boolean) => {
    ctx.set(chosenOpenAtom, open)
    localStorage.setItem(OPEN_KEY, open ? '1' : '0')
    log('Saved the session rail open state', { open })
  }
).pipe(Atom.keepAlive)

const chosenHiddenAtom = Atom.make<RailHidden | null>(null).pipe(Atom.keepAlive)

/**
 * What the user hid: `categories` holds `RailCategory.key`s and `rows` holds `railRowKey`s. Set it
 * to change and persist the choice.
 */
export const hiddenRailAtom = Atom.writable(
  (get): RailHidden =>
    get(chosenHiddenAtom) ??
    Option.getOrElse(decodeHidden(localStorage.getItem(HIDDEN_KEY) ?? ''), () => NOTHING_HIDDEN),
  (ctx, hidden: RailHidden) => {
    ctx.set(chosenHiddenAtom, hidden)
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden))
    log('Saved the hidden session rail parts', { hidden })
  }
).pipe(Atom.keepAlive)

const railFitsAtom = Atom.make(false).pipe(Atom.keepAlive)
/** Whether the cards are shown over the transcript because they do not fit beside it. */
export const railPeekAtom = Atom.make(false).pipe(Atom.keepAlive)

/** Whether the cards are on screen: the user's choice while they fit, else a temporary show. */
export const railShownAtom = Atom.make((get): boolean =>
  get(railFitsAtom) ? get(railOpenAtom) : get(railPeekAtom)
).pipe(Atom.keepAlive)

const railRowShownAtom = Atom.family((keys: string) => {
  const [categoryKey, rowKey] = keys.split('|')
  return Atom.make((get): boolean => {
    const hidden = get(hiddenRailAtom)
    return (
      get(railShownAtom) &&
      !hidden.categories.includes(categoryKey) &&
      !hidden.rows.includes(rowKey)
    )
  })
})

/**
 * Where a transcript column of at most `columnMax` px sits in a pane `width` px wide, given
 * whether the rail is `open`. `fits` says the cards fit beside the column; `shiftLeft` is how far
 * to move the centred column left so the cards do not cover it (0 when it need not move).
 */
export const railLayout = ({
  width,
  columnMax,
  open
}: {
  width: number
  columnMax: number
  open: boolean
}): { readonly fits: boolean; readonly shiftLeft: number } => {
  const fits = width >= columnMax + RAIL_SPACE
  if (!fits || !open) return { fits, shiftLeft: 0 }
  return { fits, shiftLeft: Math.max(0, RAIL_SPACE - (width - columnMax) / 2) }
}

const recordFits = (fits: boolean): void => {
  if (appRegistry.get(railFitsAtom) === fits) return
  appRegistry.set(railFitsAtom, fits)
  appRegistry.set(railPeekAtom, false)
  log('The session rail cards fit changed', { fits })
}

/**
 * {@link railLayout} for the visible pane, with the rail's open state read for you. Call it from
 * the component that owns the pane's transcript column, with the pane's content `width`
 * (`undefined` before the first measurement); it also tells the header toggle whether the cards fit.
 */
export function useRailLayout(
  width: number | undefined,
  columnMax: number
): { readonly fits: boolean; readonly shiftLeft: number } {
  const open = useAtomValue(railOpenAtom)
  const layout = railLayout({ width: width ?? 0, columnMax, open })
  useEffect(() => {
    if (width !== undefined) recordFits(layout.fits)
  }, [width, layout.fits])
  return layout
}

/**
 * Flips the rail: while the cards fit it turns them on or off and saves that; otherwise it shows
 * them over the transcript, or hides them again, without changing the saved choice.
 */
export const toggleRail = (): void => {
  if (appRegistry.get(railFitsAtom)) {
    appRegistry.set(railOpenAtom, !appRegistry.get(railOpenAtom))
    return
  }
  appRegistry.set(railPeekAtom, !appRegistry.get(railPeekAtom))
  log('Toggled the temporary session rail', { peek: appRegistry.get(railPeekAtom) })
}

/** Hides the cards shown over the transcript by {@link toggleRail}. Does nothing otherwise. */
export const endRailPeek = (): void => {
  if (!appRegistry.get(railPeekAtom)) return
  appRegistry.set(railPeekAtom, false)
  log('Ended the temporary session rail')
}

const without = (list: ReadonlyArray<string>, key: string): ReadonlyArray<string> =>
  list.filter((entry) => entry !== key)

const toggled = (list: ReadonlyArray<string>, key: string, hidden: boolean) =>
  hidden ? [...without(list, key), key] : without(list, key)

/** Hides or shows the card of `category` on every pane, and saves the choice. */
export const setRailCategoryHidden = (category: RailCategory, hidden: boolean): void => {
  const current = appRegistry.get(hiddenRailAtom)
  appRegistry.set(hiddenRailAtom, {
    ...current,
    categories: toggled(current.categories, category.key, hidden)
  })
}

/** Hides or shows `row` on every pane, and saves the choice. */
export const setRailRowHidden = (row: RailRowView, hidden: boolean): void => {
  const current = appRegistry.get(hiddenRailAtom)
  appRegistry.set(hiddenRailAtom, {
    ...current,
    rows: toggled(current.rows, railRowKey(row), hidden)
  })
}

/** Shows every card and row again. */
export const showAllRail = (): void => appRegistry.set(hiddenRailAtom, NOTHING_HIDDEN)

/**
 * Brings `row` into view: unhides it and its card, then turns the rail on, or shows it over the
 * transcript when it does not fit. Use it from a warning that stands in for a hidden row.
 */
export const revealRailRow = (row: RailRowView): void => {
  const current = appRegistry.get(hiddenRailAtom)
  appRegistry.set(hiddenRailAtom, {
    categories: without(current.categories, categoryKeyOf(row.category)),
    rows: without(current.rows, railRowKey(row))
  })
  if (appRegistry.get(railFitsAtom)) appRegistry.set(railOpenAtom, true)
  else appRegistry.set(railPeekAtom, true)
  log('Revealed a session rail row', { row: railRowKey(row) })
}

/** Whether `row` is on screen now: the rail is shown and neither the row nor its card is hidden. */
export function useRailRowShown(row: RailRowView): boolean {
  return useAtomValue(railRowShownAtom(`${categoryKeyOf(row.category)}|${railRowKey(row)}`))
}
