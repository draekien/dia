import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtom } from '@effect/atom-react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { openRightPanel } from '../right-panel-state'

/** The Subagents panel's key in the chat plugin's `PanelsSlot` list. */
export const SUBAGENTS_PANEL = { plugin: 'dia-chat', id: 'subagents' } as const

const shownSubagentAtom = Atom.family((_paneId: PaneId) =>
  Atom.make<string | undefined>(undefined).pipe(Atom.keepAlive)
)

/**
 * Which subagent the Subagents panel of pane `paneId` shows, by the id of the `Agent` call that
 * started it, and the actions that change it. `show(id)` records it and opens the right panel on
 * the Subagents panel; `showList()` returns the panel to the list. `shown` is `undefined` for the
 * list.
 */
export function useShownSubagent(paneId: PaneId): {
  readonly shown: string | undefined
  readonly show: (toolCallId: string) => void
  readonly showList: () => void
} {
  const [shown, setShown] = useAtom(shownSubagentAtom(paneId))
  return {
    shown,
    show: (toolCallId) => {
      setShown(toolCallId)
      openRightPanel(paneId, SUBAGENTS_PANEL)
      Effect.runSync(Effect.logDebug('Showed a subagent in the panel', { paneId, toolCallId }))
    },
    showList: () => {
      setShown(undefined)
      Effect.runSync(Effect.logDebug('Showed the subagent list', { paneId }))
    }
  }
}
