import { createContext } from 'react'

/**
 * The working directory of the pane whose transcript renders below, `''` outside a pane. Read it to
 * resolve a relative path an agent named.
 */
export const PaneDirectoryContext = createContext('')
