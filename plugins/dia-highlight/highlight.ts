import { ServiceKey } from '@dia/plugin'
import { Predicate } from 'effect'
import type { ComponentType } from 'react'
import type { Line } from './tokens'

export type { Line, Token } from './tokens'
export { splitLines } from './tokens'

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

/** One line of a `HighlightDocument`: its text without its line ending, and its tokens once highlighted. */
export interface DocumentLine {
  readonly text: string
  /** `undefined` while the line is not highlighted yet, or lies past the highlight limit. */
  readonly tokens: Line | undefined
}

/**
 * A document of code that grows by appending, highlighted line by line in the background. Lines
 * that start before character 2,000,000 are highlighted; lines after them stay plain. Create one per
 * shown file with `Highlight.openDocument`, and `close` it when the file is no longer shown.
 */
export interface HighlightDocument {
  /** Adds `text` to the end of the document. Its lines are readable at once; their tokens follow. */
  readonly append: (text: string) => void
  /** Marks the text complete, so the last line, which no line ending finished, is highlighted too. */
  readonly finish: () => void
  /** Ends highlighting and releases the worker's state for this document. Further calls do nothing. */
  readonly close: () => void
  /**
   * Calls `listener` after changes to the lines or tokens, at most once per animation frame; returns
   * the unsubscribe function. `subscribe` and `version` are stable references, safe to pass to
   * `useSyncExternalStore`.
   */
  readonly subscribe: (listener: () => void) => () => void
  /** A number that changes only when the lines or tokens change. */
  readonly version: () => number
  /** The number of lines, at least 1: empty text is one empty line. */
  readonly lineCount: () => number
  /**
   * Line `index` (0-based, below `lineCount()`). The last line is the text after the last line
   * ending, possibly empty. Returns the same object until that line's text or tokens change.
   */
  readonly line: (index: number) => DocumentLine
}

/** Props of `CodeLine`: one numbered line, drawn the way `CodeBlock` draws its lines. */
export interface CodeLineProps {
  readonly line: DocumentLine
  /** The 1-based line number shown in the gutter. */
  readonly number: number
  readonly mark?: LineMark | undefined
}

/**
 * What `dia-highlight` provides: `CodeBlock` draws code with syntax highlighting, line numbers and line
 * marks, in colours that follow dia's light or dark theme without highlighting again.
 */
export interface Highlight {
  readonly CodeBlock: ComponentType<CodeBlockProps>
  /**
   * Draws one numbered line as one `[data-line]` element carrying `data-mark`; with no tokens it
   * draws the text plain. Draw it inside an element with the `dia-code` class, as `CodeBlock` does;
   * that class styles the gutter and marks. Inside a `.dia-code[data-nowrap]` ancestor the line does
   * not wrap.
   */
  readonly CodeLine: ComponentType<CodeLineProps>
  /**
   * A new empty document for the file at `path`. dia-highlight chooses the language from the path's
   * extension; an unknown extension draws plain.
   */
  readonly openDocument: (path: string) => HighlightDocument
}

const isComponent = (value: unknown): boolean =>
  Predicate.isFunction(value) ||
  (Predicate.isObject(value) && Predicate.hasProperty(value, '$$typeof'))

const isHighlight = (value: unknown): value is Highlight =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, 'CodeBlock') &&
  isComponent(value.CodeBlock) &&
  Predicate.hasProperty(value, 'CodeLine') &&
  isComponent(value.CodeLine) &&
  Predicate.hasProperty(value, 'openDocument') &&
  Predicate.isFunction(value.openDocument)

/**
 * dia's code highlighter, which the `dia-highlight` plugin provides once its worker has loaded Shiki.
 * Read it with `useProvided(HighlightKey)`; it is `undefined` before then, so a reader draws plain code.
 */
export const HighlightKey = ServiceKey.make('highlight', isHighlight)
