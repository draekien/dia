import type { PaneId } from '@dia-plugin/dia-workspace/workspace'

/** The file a pane's File panel shows. */
export interface ShownFile {
  /** The path as `openFile` received it: absolute, or relative to the pane's directory. */
  readonly path: string
  /** The 1-based line to scroll to and mark, if any. */
  readonly line: number | undefined
  /** Increases on every `show`, so showing the same path and line again scrolls again. */
  readonly request: number
}

/** The file each pane's File panel shows; make one per `dia-files` renderer entry with {@link makeShownFiles}. */
export interface ShownFiles {
  /** Makes pane `paneId` show `path`, scrolled to `line` when it is given. */
  readonly show: (paneId: PaneId, path: string, line: number | undefined) => void
  /** The file pane `paneId` shows; `undefined` before the first `show` for it. */
  readonly get: (paneId: PaneId) => ShownFile | undefined
  /** Calls `listener` after every `show`; returns the unsubscribe function. A stable reference. */
  readonly subscribe: (listener: () => void) => () => void
}

/** Makes an empty {@link ShownFiles} store. */
export const makeShownFiles = (): ShownFiles => {
  const shown = new Map<PaneId, ShownFile>()
  const listeners = new Set<() => void>()
  let requests = 0
  return {
    show: (paneId, path, line) => {
      shown.set(paneId, { path, line, request: ++requests })
      for (const listener of listeners) listener()
    },
    get: (paneId) => shown.get(paneId),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
