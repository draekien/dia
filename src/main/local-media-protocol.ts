import { localMediaPathOf, mediaMimeType } from '@shared/local-media'
import { Data, Effect, FileSystem, Stream } from 'effect'

/** A request `protocol.handle` passes to a handler: Electron sets `initiatorOrigin` on it. */
export type LocalMediaRequest = Request & { readonly initiatorOrigin?: string }

type ByteRange = Data.TaggedEnum<{
  Whole: Record<never, never>
  Part: { readonly start: number; readonly end: number }
  Unsatisfiable: Record<never, never>
}>

const ByteRange = Data.taggedEnum<ByteRange>()

const SINGLE_RANGE = /^bytes=(\d*)-(\d*)$/

const lastBytes = (length: number, size: number): ByteRange =>
  length === 0 || size === 0
    ? ByteRange.Unsatisfiable()
    : ByteRange.Part({ start: Math.max(size - length, 0), end: size - 1 })

const byteRangeOf = (header: string | null, size: number): ByteRange => {
  const [, first = '', last = ''] = SINGLE_RANGE.exec(header ?? '') ?? []
  if (first === '') return last === '' ? ByteRange.Whole() : lastBytes(Number(last), size)
  const start = Number(first)
  const end = last === '' ? Number.POSITIVE_INFINITY : Number(last)
  if (end < start) return ByteRange.Whole()
  return start >= size
    ? ByteRange.Unsatisfiable()
    : ByteRange.Part({ start, end: Math.min(end, size - 1) })
}

const refused = (url: string, reason: string): Effect.Effect<Response> =>
  Effect.logWarning('Refused a local media request', { url, reason }).pipe(
    Effect.as(new Response('forbidden', { status: 403 }))
  )

const fileResponse = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  file: { readonly path: string; readonly mimeType: string; readonly size: number },
  range: ByteRange
) {
  if (range._tag === 'Unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${file.size}` }
    })
  }
  const part = range._tag === 'Part' ? range : undefined
  const start = part?.start ?? 0
  const length = part === undefined ? file.size : part.end - part.start + 1
  const body = yield* Stream.toReadableStreamEffect(
    fs
      .stream(file.path, { offset: start, bytesToRead: length })
      .pipe(
        Stream.tapError((cause) =>
          Effect.logWarning('Reading local media failed', { path: file.path, cause: String(cause) })
        )
      )
  )
  return new Response(body, {
    status: part === undefined ? 200 : 206,
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      ...(part === undefined
        ? {}
        : { 'Content-Range': `bytes ${part.start}-${part.end}/${file.size}` })
    }
  })
})

/**
 * Answers a `dia-media:` request with the file's bytes and the `Content-Type` of its extension,
 * reading the file as the response body is read; a `Range` header naming one byte range gets 206
 * with that part, or 416 when the range is outside the file. 404 when the file is missing,
 * unreadable or not a file; 403, logged as a warning, when the URL names no absolute image or video
 * path or the request's `initiatorOrigin` is not one of `rendererOrigins`. Run the returned effect
 * with a `FileSystem` from the handler passed to `protocol.handle`.
 */
export const serveLocalMedia =
  (rendererOrigins: ReadonlyArray<string>) =>
  (request: LocalMediaRequest): Effect.Effect<Response, never, FileSystem.FileSystem> =>
    Effect.gen(function* () {
      const path = localMediaPathOf(request.url)
      const mimeType = path === undefined ? undefined : mediaMimeType(path)
      if (path === undefined || mimeType === undefined) {
        return yield* refused(request.url, 'not an absolute image or video path')
      }
      const origin = request.initiatorOrigin
      if (origin === undefined || !rendererOrigins.includes(origin)) {
        return yield* refused(request.url, `origin ${origin ?? 'absent'}`)
      }
      const fs = yield* FileSystem.FileSystem
      const notFound = (reason: string): Effect.Effect<Response> =>
        Effect.logDebug('Local media not readable', { path, reason }).pipe(
          Effect.as(new Response('not found', { status: 404 }))
        )
      return yield* Effect.gen(function* () {
        const info = yield* fs.stat(path)
        if (info.type !== 'File') return yield* notFound('not a file')
        yield* fs.access(path, { readable: true })
        const size = Number(info.size)
        const range = byteRangeOf(request.headers.get('Range'), size)
        yield* Effect.logDebug('Serving local media', { path, size, range: range._tag })
        return yield* fileResponse(fs, { path, mimeType, size }, range)
      }).pipe(Effect.catch((cause) => notFound(String(cause))))
    })
