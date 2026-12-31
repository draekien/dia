import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import {
  type BottomPanelState,
  bottomPanelStateAtom,
  bottomPanelsAvailableAtom
} from '../bottom-panel-state'

/** The bottom panel state of the tab showing `paneId`; closed at the default height until changed. */
export function useBottomPanel(paneId: PaneId): BottomPanelState {
  return useAtomValue(bottomPanelStateAtom(paneId))
}

/** Whether the visible tab has any bottom panel to show, as last recorded by `recordBottomPanelsAvailable`. */
export function useBottomPanelsAvailable(): boolean {
  return useAtomValue(bottomPanelsAvailableAtom)
}
