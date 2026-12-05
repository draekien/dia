import { followHost, useProvided } from '@dia/renderer-plugin'
import { type Highlight, HighlightKey } from '@dia-plugin/dia-highlight/highlight'
import { Data, Effect, Fiber, Option, Schema, Stream } from 'effect'
import { useEffect, useState } from 'react'
import { type FilePart, FileUnavailable, FileUnreadable, ReadFile } from '../calls'
import { type FileLines, PlainLines } from '../plain-lines'

const PLUGIN = 'dia-files'

/** The largest Markdown file, in bytes, the File panel keeps the text of to draw it rendered. */
export const MAX_RENDERED_SIZE = 1_000_000

/** What the File panel knows about the file it reads. */
export type FileState = Data.TaggedEnum<{
  Loading: Record<never, never>
  Image: { readonly size: number }
  Text: {
    readonly size: number
    readonly lines: FileLines
    readonly text: string | undefined
    readonly complete: boolean
  }
  Unavailable: { readonly reason: FileUnavailable }
}>

/** Constructors and matchers for {@link FileState}. */
export const FileState = Data.taggedEnum<FileState>()

/** True for a path the File panel can draw as rendered Markdown, by its extension. */
export const isMarkdownPath = (path: string): boolean => /\.(md|markdown)$/i.test(path)

const isFileUnavailable = Schema.is(FileUnavailable)

interface GrowingLines {
  readonly lines: FileLines
  readonly append: (text: string) => void
  readonly finish: () => void
  readonly close: () => void
}

const growingLines = (highlight: Highlight | undefined, path: string): GrowingLines => {
  if (highlight !== undefined) {
    const document = highlight.openDocument(path)
    return {
      lines: document,
      append: document.append,
      finish: document.finish,
      close: document.close
    }
  }
  const plain = new PlainLines()
  return { lines: plain, append: plain.append, finish: () => {}, close: () => {} }
}

class FileReading {
  readonly #path: string
  readonly #highlight: Highlight | undefined
  readonly #publish: (state: FileState) => void
  #size = 0
  #started = false
  #growing: GrowingLines | undefined
  #text: string | undefined

  constructor(path: string, highlight: Highlight | undefined, publish: (state: FileState) => void) {
    this.#path = path
    this.#highlight = highlight
    this.#publish = publish
  }

  readonly receive = (value: Option.Option<FilePart>): Effect.Effect<void> =>
    Option.match(value, {
      onNone: () => Effect.sync(this.#restart),
      onSome: (part) =>
        part._tag === 'FileHeader' ? this.#header(part.size, part.kind) : this.#textPart(part.text)
    })

  readonly complete = (): void => {
    if (this.#growing === undefined) return
    this.#growing.finish()
    this.#publishText(true)
  }

  readonly fail = (error: unknown): Effect.Effect<void> => {
    this.close()
    if (isFileUnavailable(error))
      return Effect.sync(() => this.#publish(FileState.Unavailable({ reason: error })))
    return Effect.logWarning('Reading a file failed', {
      path: this.#path,
      error: String(error)
    }).pipe(
      Effect.andThen(
        Effect.sync(() =>
          this.#publish(
            FileState.Unavailable({ reason: new FileUnreadable({ message: String(error) }) })
          )
        )
      )
    )
  }

  readonly close = (): void => {
    this.#growing?.close()
    this.#growing = undefined
    this.#text = undefined
  }

  readonly #restart = (): void => {
    this.close()
    this.#size = 0
    this.#started = false
    this.#publish(FileState.Loading())
  }

  #header(size: number, kind: 'text' | 'image'): Effect.Effect<void> {
    if (this.#started)
      return Effect.logWarning('Ignored a second file header', { path: this.#path })
    return Effect.sync(() => {
      this.#started = true
      this.#size = size
      if (kind === 'image') {
        this.#publish(FileState.Image({ size }))
        return
      }
      this.#growing = growingLines(this.#highlight, this.#path)
      this.#text = isMarkdownPath(this.#path) && size <= MAX_RENDERED_SIZE ? '' : undefined
      this.#publishText(false)
    })
  }

  #textPart(text: string): Effect.Effect<void> {
    const growing = this.#growing
    if (growing === undefined)
      return Effect.logWarning('Ignored file text before its header', { path: this.#path })
    return Effect.sync(() => {
      growing.append(text)
      if (this.#text === undefined) return
      this.#text += text
      this.#publishText(false)
    })
  }

  #publishText(complete: boolean): void {
    if (this.#growing === undefined) return
    this.#publish(
      FileState.Text({ size: this.#size, lines: this.#growing.lines, text: this.#text, complete })
    )
  }
}

/**
 * Reads the file at the absolute `path` through the `dia-files` host, and re-renders as it arrives:
 * `Loading` until the host answers, then `Image`, `Text` (whose `lines` grow as the text arrives,
 * highlighted when dia-highlight is loaded) or `Unavailable`. Pass `undefined` to read nothing. A
 * new `path` starts a new read; unmounting stops it.
 */
export const useFile = (path: string | undefined): FileState => {
  const highlight = useProvided(HighlightKey)
  const [state, setState] = useState<FileState>(FileState.Loading())
  useEffect(() => {
    if (path === undefined) return
    const reading = new FileReading(path, highlight, setState)
    const fiber = Effect.runFork(
      followHost(PLUGIN, ReadFile, { path }).pipe(
        Stream.runForEach(reading.receive),
        Effect.matchEffect({
          onSuccess: () => Effect.sync(reading.complete),
          onFailure: reading.fail
        })
      )
    )
    return () => {
      Effect.runFork(Fiber.interrupt(fiber))
      reading.close()
    }
  }, [path, highlight])
  return state
}
