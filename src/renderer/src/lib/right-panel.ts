import { useAtomValue } from '@effect/atom-react'
import type { PaneId } from '@shared/domain/pane'
import type { ListEntry } from '@shared/plugin/list-slot'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import type { ComponentType } from 'react'
import { appRegistry } from './workspace-atoms'

/**
 * A panel the right panel region draws: an entry of the chat plugin's panel list. The region draws
 * the frame and `title`; `component` draws the body for the pane it is given.
 */
export type RightPanelView = ListEntry<{
  readonly id: string
  readonly order: number
  readonly title: string
  readonly component: ComponentType<{ readonly paneId: PaneId }>
}>

const panelKey = (plugin: string, id: string): string => `${plugin}.${id}`

/** The app-wide key of `panel`, `<plugin>.<id>`, under which a tab remembers its selected panel. */
export const rightPanelKey = (panel: RightPanelView): string =>
  panelKey(panel.key.plugin, panel.key.id)

/** The narrowest the region draws, in px; it wins over {@link TRANSCRIPT_MIN_WIDTH} in a pane under 640px. */
export const RIGHT_PANEL_MIN_WIDTH = 240
/** The narrowest the transcript area beside the region becomes while the pane is at least 640px wide, in px. */
export const TRANSCRIPT_MIN_WIDTH = 400
/** The share of the pane's width a tab's region takes until the user resizes it. */
export const RIGHT_PANEL_DEFAULT_SHARE = 1 / 3

const SAME_WIDTH_TOLERANCE = 0.5

/**
 * One tab's right panel: whether it is open, the key of the panel the user chose, and the share of
 * the pane's width it asks for.
 */
export interface RightPanelState {
  readonly open: boolean
  readonly selected: string | undefined
  /** A number in (0, 1]; the region draws at {@link drawnRightPanelWidth} of this share. */
  readonly share: number
}

const CLOSED: RightPanelState = {
  open: false,
  selected: undefined,
  share: RIGHT_PANEL_DEFAULT_SHARE
}

const log = (message: string, annotations?: Record<string, unknown>): void =>
  Effect.runSync(Effect.logDebug(message, annotations))

const rightPanelStateAtom = Atom.family((_paneId: PaneId) =>
  Atom.make<RightPanelState>(CLOSED).pipe(Atom.keepAlive)
)

const panelsAvailableAtom = Atom.make(false).pipe(Atom.keepAlive)

const update = (paneId: PaneId, change: Partial<RightPanelState>): void => {
  const atom = rightPanelStateAtom(paneId)
  appRegistry.set(atom, { ...appRegistry.get(atom), ...change })
}

/** The right panel state of the tab showing `paneId`; closed at the default share until changed. */
export function useRightPanel(paneId: PaneId): RightPanelState {
  return useAtomValue(rightPanelStateAtom(paneId))
}

/**
 * Whether the right panel of the tab showing `paneId` is open on the panel with `id` that plugin
 * `plugin` added. `false` while the user has chosen no panel, even when the region shows that
 * panel first.
 */
export function useRightPanelShows(
  paneId: PaneId,
  panel: { readonly plugin: string; readonly id: string }
): boolean {
  const { open, selected } = useRightPanel(paneId)
  return open && selected === panelKey(panel.plugin, panel.id)
}

/** Whether the visible tab has any panel to show, as last recorded by {@link recordPanelsAvailable}. */
export function usePanelsAvailable(): boolean {
  return useAtomValue(panelsAvailableAtom)
}

/**
 * Records whether the visible tab has any panel, for the header toggle. Call it from the component
 * that draws the region with `true` or `false` as panels come and go, and with `false` when it unmounts.
 */
export const recordPanelsAvailable = (available: boolean): void => {
  if (appRegistry.get(panelsAvailableAtom) === available) return
  appRegistry.set(panelsAvailableAtom, available)
  log('The right panels available changed', { available })
}

/** Opens the right panel of the tab showing `paneId`, or closes it when open. */
export const toggleRightPanel = (paneId: PaneId): void => {
  const open = !appRegistry.get(rightPanelStateAtom(paneId)).open
  update(paneId, { open })
  log('Toggled the right panel', { paneId, open })
}

/** Shows the panel with `key` in the right panel of the tab showing `paneId`. */
export const selectRightPanel = (paneId: PaneId, key: string): void => {
  update(paneId, { selected: key })
  log('Selected a right panel', { paneId, key })
}

/**
 * Opens the right panel of the tab showing `paneId` on the panel with `id` that plugin `plugin`
 * added to the panel list. Call it from a plugin's UI to show its own panel, for example when the
 * user picks a row that the panel details.
 */
export const openRightPanel = (
  paneId: PaneId,
  panel: { readonly plugin: string; readonly id: string }
): void => {
  const selected = panelKey(panel.plugin, panel.id)
  update(paneId, { open: true, selected })
  log('Opened the right panel on a panel', { paneId, selected })
}

/**
 * Sets the width of the tab showing `paneId` to `width` px in a pane `paneWidth` px wide, fitted by
 * {@link fitRightPanelWidth}; the tab keeps that share of the pane as the pane resizes. Does nothing
 * when `paneWidth` is not positive, or when the fitted width is within half a pixel of the width the
 * region draws now, as when a pane under 640px pins the region at its minimum.
 */
export const resizeRightPanel = (paneId: PaneId, width: number, paneWidth: number): void => {
  if (paneWidth <= 0) {
    log('Ignored a right panel resize without a pane width', { paneId })
    return
  }
  const fitted = fitRightPanelWidth(width, paneWidth)
  const drawn = drawnRightPanelWidth(appRegistry.get(rightPanelStateAtom(paneId)).share, paneWidth)
  if (Math.abs(fitted - drawn) <= SAME_WIDTH_TOLERANCE) return
  const share = fitted / paneWidth
  update(paneId, { share })
  log('Resized the right panel', { paneId, share })
}

/** Returns the region of the tab showing `paneId` to {@link RIGHT_PANEL_DEFAULT_SHARE} of the pane. */
export const resetRightPanelWidth = (paneId: PaneId): void => {
  update(paneId, { share: RIGHT_PANEL_DEFAULT_SHARE })
  log('Reset the right panel width', { paneId })
}

/**
 * The panel to show among `panels` (in list order): the one whose key is `selected`, or the first
 * when `selected` is unset or names a panel that is gone; `undefined` when `panels` is empty.
 */
export const shownPanel = (
  panels: ReadonlyArray<RightPanelView>,
  selected: string | undefined
): RightPanelView | undefined =>
  panels.find((panel) => rightPanelKey(panel) === selected) ?? panels[0]

/**
 * The width in px to give the region when `width` is asked for in a pane `paneWidth` px wide: no
 * wider than leaves the transcript {@link TRANSCRIPT_MIN_WIDTH}, and at least
 * {@link RIGHT_PANEL_MIN_WIDTH}, which wins in a pane under 640px.
 */
export const fitRightPanelWidth = (width: number, paneWidth: number): number =>
  Math.max(RIGHT_PANEL_MIN_WIDTH, Math.min(width, paneWidth - TRANSCRIPT_MIN_WIDTH))

/**
 * The width in px the region draws at with `share` in a pane `paneWidth` px wide, unrounded. It
 * matches the region's CSS width, minimum and maximum, which read the same constants.
 */
export const drawnRightPanelWidth = (share: number, paneWidth: number): number =>
  fitRightPanelWidth(share * paneWidth, paneWidth)
