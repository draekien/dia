import { ServiceKey } from '@dia/plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Predicate } from 'effect'

/** What `dia-files` provides to other plugins. */
export interface Files {
  /**
   * Shows the file at `path` in the File panel of pane `paneId` and opens that pane's right panel on
   * it, replacing the file shown before. `path` is absolute, or relative to the pane's directory.
   * `line` (1-based) scrolls the file to that line and marks it once the line has arrived; a `line`
   * that is not a positive integer is ignored.
   */
  readonly openFile: (paneId: PaneId, path: string, line?: number) => void
}

const isFiles = (value: unknown): value is Files =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, 'openFile') &&
  Predicate.isFunction(value.openFile)

/**
 * The service key `dia-files` provides; read it with `useProvided(FilesKey)`. It is `undefined`
 * while `dia-files` is not loaded.
 */
export const FilesKey = ServiceKey.make('files', isFiles)
