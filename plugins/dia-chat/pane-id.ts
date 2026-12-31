import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { createContext } from 'react'

/**
 * The id of the pane whose transcript renders below, `undefined` outside a pane (an archived
 * transcript). Read it to act on the pane a reply belongs to, such as opening a file it names in
 * that pane's File panel.
 */
export const PaneIdContext = createContext<PaneId | undefined>(undefined)
