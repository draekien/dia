import { type DocumentLine, splitLines } from '@dia-plugin/dia-highlight/highlight'

/**
 * The lines of a file as the File panel reads them: a highlighted document, or {@link PlainLines}
 * while dia-highlight is not loaded. The read members of `HighlightDocument`.
 */
export interface FileLines {
  /** Calls `listener` after the lines change; returns the unsubscribe function. A stable reference. */
  readonly subscribe: (listener: () => void) => () => void
  /** A number that changes only when the lines change. */
  readonly version: () => number
  /** The number of lines, at least 1. */
  readonly lineCount: () => number
  /** Line `index` (0-based); the same object until that line changes. */
  readonly line: (index: number) => DocumentLine
}

/** An appendable list of plain lines, split on `\n` or `\r\n`, that the File panel draws without highlighting. */
export class PlainLines implements FileLines {
  readonly #lines: Array<DocumentLine> = [{ text: '', tokens: undefined }]
  readonly #listeners = new Set<() => void>()
  #version = 0

  /** Adds `text` to the end and notifies subscribers. */
  readonly append = (text: string): void => {
    if (text === '') return
    const last = this.#lines.pop()?.text ?? ''
    for (const lineText of splitLines(last + text))
      this.#lines.push({ text: lineText, tokens: undefined })
    this.#version++
    for (const listener of this.#listeners) listener()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  readonly version = (): number => this.#version

  readonly lineCount = (): number => this.#lines.length

  readonly line = (index: number): DocumentLine =>
    this.#lines[index] ?? { text: '', tokens: undefined }
}
