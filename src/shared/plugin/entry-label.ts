import type { ComponentType } from 'react'

/**
 * The text of a list entry shown inside its owner's button or menu item. A list's entry type
 * extends it, and the list's owner draws it with `EntryLabelContent` from `@dia/renderer-plugin`.
 */
export interface EntryLabel {
  /** The accessible name and the search text; also drawn unless the entry has `content`. */
  readonly label: string
  /**
   * Drawn in place of `label`. Assistive technology reads `label` instead, so draw nothing
   * interactive. When it throws, `label` is drawn.
   */
  readonly content?: ComponentType
}
