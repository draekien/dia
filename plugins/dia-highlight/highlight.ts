import { ServiceKey } from '@dia/plugin'
import { Predicate } from 'effect'
import type { ComponentType } from 'react'

/**
 * How a line of a code block is drawn: with the highlight background (`highlighted`), or with the
 * added (`added`) or removed (`removed`) background of a diff.
 */
export type LineMark = 'highlighted' | 'added' | 'removed'

/** Props of the `CodeBlock` that `dia-highlight` provides. */
export interface CodeBlockProps {
  /**
   * The full code on every render. While the code only grows, as in a streamed reply, lines already
   * highlighted are not highlighted again.
   */
  readonly code: string
  /** A language id or alias such as `ts`, `typescript` or `sh`; an unknown or absent one draws plain text. */
  readonly language?: string
  /** The marked lines, by 1-based line number. Read during render only, so a new map each render is fine. */
  readonly marks?: ReadonlyMap<number, LineMark>
}

/**
 * What `dia-highlight` provides: `CodeBlock` draws code with syntax highlighting, line numbers and line
 * marks, in colours that follow dia's light or dark theme without highlighting again.
 */
export interface Highlight {
  readonly CodeBlock: ComponentType<CodeBlockProps>
}

const isHighlight = (value: unknown): value is Highlight =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, 'CodeBlock') &&
  Predicate.isFunction(value.CodeBlock)

/**
 * dia's code highlighter, which the `dia-highlight` plugin provides once its highlighter has loaded.
 * Read it with `useProvided(HighlightKey)`; it is `undefined` before then, so a reader draws plain code.
 */
export const HighlightKey = ServiceKey.make('highlight', isHighlight)
