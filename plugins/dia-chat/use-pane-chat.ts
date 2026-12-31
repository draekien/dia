import { emptyPaneChatState, type PaneChatState } from '@dia-plugin/dia-run-events/chat'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { paneChatAtom } from './pane-chat-atoms'

/** The chat state of pane `paneId`, or the empty state until it loads. */
export function usePaneChat(paneId: PaneId): PaneChatState {
  return AsyncResult.getOrElse(useAtomValue(paneChatAtom(paneId)), () => emptyPaneChatState)
}
