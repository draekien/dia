import type { ListEntryKey } from '@dia/plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import {
  panelKey,
  panelsAvailableAtom,
  type RightPanelState,
  rightPanelStateAtom
} from '../right-panel-state'

/** The right panel state of the tab showing `paneId`; closed at the default share until changed. */
export function useRightPanel(paneId: PaneId): RightPanelState {
  return useAtomValue(rightPanelStateAtom(paneId))
}

/**
 * Whether the right panel of the tab showing `paneId` is open on the panel with `id` that plugin
 * `plugin` added. `false` while the user has chosen no panel, even when the region shows that
 * panel first.
 */
export function useRightPanelShows(paneId: PaneId, panel: ListEntryKey): boolean {
  const { open, selected } = useRightPanel(paneId)
  return open && selected === panelKey(panel)
}

/** Whether the visible tab has any panel to show, as last recorded by `recordPanelsAvailable`. */
export function usePanelsAvailable(): boolean {
  return useAtomValue(panelsAvailableAtom)
}
