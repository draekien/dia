import { isImagePath, isVideoPath } from '@dia/plugin'
import { Effect, type FileSystem, type PlatformError, Stream } from 'effect'
import {
  FileHeader,
  FileIsBinary,
  FileNotFound,
  type FilePart,
  FileText,
  FileTooLarge,
  type FileUnavailable,
  FileUnreadable,
  MAX_FILE_SIZE,
  NotAFile
} from './calls'

/** The number of bytes `readFile` reads at a time; the binary check looks at the first of them. */
export const CHUNK_SIZE = 64 * 1024

const unavailableOf =
  (path: string) =>
  (error: PlatformError.PlatformError): Effect.Effect<never, FileUnavailable> =>
    error.reason._tag === 'NotFound'
      ? Effect.fail(new FileNotFound())
      : Effect.logWarning('Could not read a file', { path, error: error.message }).pipe(
          Effect.andThen(Effect.fail(new FileUnreadable({ message: error.message })))
        )

const textParts = (
  fs: FileSystem.FileSystem,
  path: string,
  header: typeof FileHeader.Type
): Stream.Stream<FilePart, FileUnavailable> =>
  Stream.suspend(() => {
    const decoder = new TextDecoder('utf-8')
    let started = false
    const partsOf = (chunk: Uint8Array): Effect.Effect<Array<FilePart>, FileIsBinary> =>
      Effect.gen(function* () {
        const parts: Array<FilePart> = []
        if (!started) {
          if (chunk.includes(0)) return yield* new FileIsBinary()
          started = true
          parts.push(header)
        }
        const text = decoder.decode(chunk, { stream: true })
        if (text !== '') parts.push(FileText.make({ text }))
        return parts
      })
    const rest = (): Array<FilePart> => {
      const parts: Array<FilePart> = started ? [] : [header]
      const text = decoder.decode()
      if (text !== '') parts.push(FileText.make({ text }))
      return parts
    }
    return fs.stream(path, { chunkSize: CHUNK_SIZE, bytesToRead: header.size }).pipe(
      Stream.catch((error) => Stream.fromEffect(unavailableOf(path)(error))),
      Stream.mapEffect(partsOf),
      Stream.concat(Stream.suspend(() => Stream.make(rest()))),
      Stream.flattenIterable
    )
  })

const kindOf = (path: string): (typeof FileHeader.Type)['kind'] => {
  if (isVideoPath(path)) return 'video'
  return isImagePath(path) ? 'image' : 'text'
}

/**
 * Reads the file at the absolute `path` from `fs` as the `ReadFile` stream: one `FileHeader` with
 * its size and kind, then, for a text file, its content as UTF-8 `FileText` parts. Fails with
 * `FileNotFound`, `NotAFile`, `FileTooLarge` (a text or image file over {@link MAX_FILE_SIZE} bytes), `FileIsBinary` (a
 * NUL byte in the first {@link CHUNK_SIZE} bytes) or `FileUnreadable`, before emitting anything.
 */
export const readFile = (
  fs: FileSystem.FileSystem,
  path: string
): Stream.Stream<FilePart, FileUnavailable> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const info = yield* fs.stat(path).pipe(Effect.catch(unavailableOf(path)))
      if (info.type !== 'File') return yield* new NotAFile()
      const size = Number(info.size)
      const kind = kindOf(path)
      if (kind !== 'video' && size > MAX_FILE_SIZE) return yield* new FileTooLarge({ size })
      yield* Effect.logDebug('Reading a file', { path, size, kind })
      const header = FileHeader.make({ size, kind })
      return kind === 'text' ? textParts(fs, path, header) : Stream.make(header)
    })
  )
