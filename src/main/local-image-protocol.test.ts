// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test writes fixture image files to a temp directory.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test builds paths into the temp directory.
import { join } from 'node:path'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { localImageUrl } from '@shared/local-image'
import { Effect, Logger } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type LocalImageRequest, serveLocalImage } from './local-image-protocol'

const RENDERER = 'dia://app'
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

let directory = ''

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dia-local-image-'))
  await writeFile(join(directory, 'shot.png'), PNG_BYTES)
  await writeFile(join(directory, 'secrets.txt'), 'secret')
})

afterAll(() => rm(directory, { recursive: true, force: true }))

const requestFor = (url: string, initiatorOrigin?: string): LocalImageRequest =>
  Object.assign(new Request(url), initiatorOrigin === undefined ? {} : { initiatorOrigin })

const serveLogging = (request: LocalImageRequest, logger: Logger.Logger<unknown, void>) =>
  Effect.runPromise(
    serveLocalImage([RENDERER])(request).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.provide(Logger.layer([logger]))
    )
  )

const serve = (request: LocalImageRequest): Promise<Response> =>
  serveLogging(
    request,
    Logger.make(() => undefined)
  )

describe('serveLocalImage', () => {
  it('serves a png with its content type and no caching', async () => {
    const response = await serve(requestFor(localImageUrl(join(directory, 'shot.png')), RENDERER))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG_BYTES)
  })

  it('answers 404 for an image file that does not exist', async () => {
    const response = await serve(requestFor(localImageUrl(join(directory, 'gone.png')), RENDERER))

    expect(response.status).toBe(404)
  })

  it.each([
    ['a non-image file', () => localImageUrl(join(directory, 'secrets.txt'))],
    ['a relative path', () => localImageUrl('shot.png')],
    ['a network share', () => localImageUrl('\\\\host\\share\\shot.png')]
  ])('answers 403 for %s', async (_, url) => {
    const response = await serve(requestFor(url(), RENDERER))

    expect(response.status).toBe(403)
  })

  it.each([
    ['another origin', 'https://example.com'],
    ['an opaque origin', 'null'],
    ['no origin', undefined]
  ])('answers 403 for a request from %s', async (_, origin) => {
    const response = await serve(requestFor(localImageUrl(join(directory, 'shot.png')), origin))

    expect(response.status).toBe(403)
  })

  it('logs a warning for a refused request', async () => {
    const levels: Array<string> = []
    await serveLogging(
      requestFor(localImageUrl(join(directory, 'secrets.txt')), RENDERER),
      Logger.make(({ logLevel }) => {
        levels.push(logLevel)
      })
    )

    expect(levels).toEqual(['Warn'])
  })
})
