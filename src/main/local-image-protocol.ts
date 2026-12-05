import { imageMimeType, localImagePathOf } from '@shared/local-image'
import { Effect, FileSystem } from 'effect'

/** The scheme `localImageUrl` builds; register it with `protocol.registerSchemesAsPrivileged` before `ready`. */
export const LOCAL_IMAGE_SCHEME = 'dia-image'

/** A request `protocol.handle` passes to a handler: Electron sets `initiatorOrigin` on it. */
export type LocalImageRequest = Request & { readonly initiatorOrigin?: string }

const refused = (url: string, reason: string): Effect.Effect<Response> =>
  Effect.logWarning('Refused a local image request', { url, reason }).pipe(
    Effect.as(new Response('forbidden', { status: 403 }))
  )

/**
 * Answers a `dia-image:` request with the file's bytes and the `Content-Type` of its extension;
 * 404 when the file is missing or unreadable; 403, logged as a warning, when the URL names no
 * absolute image path or the request's `initiatorOrigin` is not one of `rendererOrigins`. Run the
 * returned effect with a `FileSystem` from the handler passed to `protocol.handle`.
 */
export const serveLocalImage =
  (rendererOrigins: ReadonlyArray<string>) =>
  (request: LocalImageRequest): Effect.Effect<Response, never, FileSystem.FileSystem> =>
    Effect.gen(function* () {
      const path = localImagePathOf(request.url)
      const mimeType = path === undefined ? undefined : imageMimeType(path)
      if (path === undefined || mimeType === undefined) {
        return yield* refused(request.url, 'not an absolute image path')
      }
      const origin = request.initiatorOrigin
      if (origin === undefined || !rendererOrigins.includes(origin)) {
        return yield* refused(request.url, `origin ${origin ?? 'absent'}`)
      }
      const fs = yield* FileSystem.FileSystem
      return yield* fs.readFile(path).pipe(
        Effect.map(
          (bytes) =>
            new Response(new Uint8Array(bytes), {
              status: 200,
              headers: { 'Content-Type': mimeType, 'Cache-Control': 'no-store' }
            })
        ),
        Effect.catch((cause) =>
          Effect.logDebug('Local image not readable', { path, cause: String(cause) }).pipe(
            Effect.as(new Response('not found', { status: 404 }))
          )
        )
      )
    })
