import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useCallback, useSyncExternalStore } from 'react'
import type { ShownFile, ShownFiles } from '../shown-files'

/** The file pane `paneId` shows in `shownFiles`, re-rendering on each change; `undefined` before the first. */
export const useShownFile = (shownFiles: ShownFiles, paneId: PaneId): ShownFile | undefined => {
  const get = useCallback(() => shownFiles.get(paneId), [shownFiles, paneId])
  return useSyncExternalStore(shownFiles.subscribe, get)
}
