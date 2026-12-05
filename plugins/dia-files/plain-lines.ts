import {
  type DocumentLine,
  type HighlightDocument,
  splitLines
} from '@dia-plugin/dia-highlight/highlight'

/**
 * The lines of a file as the File panel reads them: a highlighted document, or {@link PlainLines}
 * while dia-highlight is not loaded.
 */
export type FileLines = Pick<HighlightDocument, 'subscribe' | 'version' | 'lineCount' | 'line'>

/**
 * A `HighlightDocument` that is never highlighted: an appendable list of plain lines, split on `\n`
 * or `\r\n`, that the File panel draws while dia-highlight is not loaded.
 */
export class PlainLines implements HighlightDocument {
  readonly #lines: Array<DocumentLine> = [{ text: '', tokens: undefined }]
  readonly #listeners = new Set<() => void>()
  #version = 0

  readonly append = (text: string): void => {
    if (text === '') return
    const last = this.#lines.pop()?.text ?? ''
    for (const lineText of splitLines(last + text))
      this.#lines.push({ text: lineText, tokens: undefined })
    this.#version++
    for (const listener of this.#listeners) listener()
  }

  readonly finish = (): void => {}

  readonly close = (): void => {}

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
