// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test writes fixture image files to a temp directory.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test builds paths into the temp directory.
import { join } from 'node:path'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import { localMediaUrl } from '@shared/local-media'
import { Effect, FileSystem, Layer, Logger, Stream } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type LocalMediaRequest, serveLocalMedia } from './local-media-protocol'

const RENDERER = 'dia://app'
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

let directory = ''

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dia-local-media-'))
  await writeFile(join(directory, 'shot.png'), PNG_BYTES)
  await writeFile(join(directory, 'secrets.txt'), 'secret')
  await writeFile(join(directory, 'run.webm'), '0123456789')
  await writeFile(join(directory, 'empty.webm'), '')
  await writeFile(join(directory, 'long.mp4'), new Uint8Array(1_000_000))
  await mkdir(join(directory, 'folder.webm'))
})

afterAll(() => rm(directory, { recursive: true, force: true }))

const requestFor = (url: string, initiatorOrigin?: string): LocalMediaRequest =>
  Object.assign(new Request(url), initiatorOrigin === undefined ? {} : { initiatorOrigin })

const serveLogging = (request: LocalMediaRequest, logger: Logger.Logger<unknown, void>) =>
  Effect.runPromise(
    serveLocalMedia([RENDERER])(request).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.provide(Logger.layer([logger]))
    )
  )

const serve = (request: LocalMediaRequest): Promise<Response> =>
  serveLogging(
    request,
    Logger.make(() => undefined)
  )

describe('serveLocalMedia', () => {
  it('serves a png with its content type and no caching', async () => {
    const response = await serve(requestFor(localMediaUrl(join(directory, 'shot.png')), RENDERER))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG_BYTES)
  })

  it('answers 404 for an image file that does not exist', async () => {
    const response = await serve(requestFor(localMediaUrl(join(directory, 'gone.png')), RENDERER))

    expect(response.status).toBe(404)
  })

  it.each([
    ['a non-image file', () => localMediaUrl(join(directory, 'secrets.txt'))],
    ['a relative path', () => localMediaUrl('shot.png')],
    ['a network share', () => localMediaUrl('\\\\host\\share\\shot.png')]
  ])('answers 403 for %s', async (_, url) => {
    const response = await serve(requestFor(url(), RENDERER))

    expect(response.status).toBe(403)
  })

  it.each([
    ['another origin', 'https://example.com'],
    ['an opaque origin', 'null'],
    ['no origin', undefined]
  ])('answers 403 for a request from %s', async (_, origin) => {
    const response = await serve(requestFor(localMediaUrl(join(directory, 'shot.png')), origin))

    expect(response.status).toBe(403)
  })

  it('logs a warning for a refused request', async () => {
    const levels: Array<string> = []
    await serveLogging(
      requestFor(localMediaUrl(join(directory, 'secrets.txt')), RENDERER),
      Logger.make(({ logLevel }) => {
        levels.push(logLevel)
      })
    )

    expect(levels).toEqual(['Warn'])
  })
})

const videoRequest = (range: string | undefined, file = 'run.webm'): LocalMediaRequest =>
  Object.assign(
    new Request(localMediaUrl(join(directory, file)), {
      headers: range === undefined ? {} : { Range: range }
    }),
    { initiatorOrigin: RENDERER }
  )

describe('serveLocalMedia byte ranges', () => {
  it('serves a whole video, announcing that it accepts ranges', async () => {
    const response = await serve(videoRequest(undefined))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('video/webm')
    expect(response.headers.get('Content-Length')).toBe('10')
    expect(response.headers.get('Accept-Ranges')).toBe('bytes')
    expect(await response.text()).toBe('0123456789')
  })

  it.each([
    ['bytes=2-4', 'bytes 2-4/10', '234'],
    ['bytes=7-', 'bytes 7-9/10', '789'],
    ['bytes=-3', 'bytes 7-9/10', '789'],
    ['bytes=8-100', 'bytes 8-9/10', '89'],
    ['bytes=-100', 'bytes 0-9/10', '0123456789'],
    ['bytes=0-0', 'bytes 0-0/10', '0']
  ])('answers %s with that part of the file', async (range, contentRange, body) => {
    const response = await serve(videoRequest(range))

    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe(contentRange)
    expect(response.headers.get('Content-Length')).toBe(String(body.length))
    expect(await response.text()).toBe(body)
  })

  it.each(['bytes=0-1,4-5', 'bytes=5-2', 'bytes=-', 'items=0-1', 'bytes=a-b'])(
    'serves the whole file for the header %s',
    async (range) => {
      const response = await serve(videoRequest(range))

      expect(response.status).toBe(200)
      expect(await response.text()).toBe('0123456789')
    }
  )

  it.each([
    ['bytes=10-', 'run.webm', 'bytes */10'],
    ['bytes=-0', 'run.webm', 'bytes */10'],
    ['bytes=0-', 'empty.webm', 'bytes */0']
  ])('answers 416 to %s on %s', async (range, file, contentRange) => {
    const response = await serve(videoRequest(range, file))

    expect(response.status).toBe(416)
    expect(response.headers.get('Content-Range')).toBe(contentRange)
  })

  it('answers 404 for a directory with a video name', async () => {
    const response = await serve(videoRequest(undefined, 'folder.webm'))

    expect(response.status).toBe(404)
  })

  it('stops reading the file when the response body is cancelled', async () => {
    let stopped = false
    const observed = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (fs) => ({
        ...fs,
        stream: (...args: Parameters<FileSystem.FileSystem['stream']>) =>
          fs.stream(...args).pipe(
            Stream.ensuring(
              Effect.sync(() => {
                stopped = true
              })
            )
          )
      }))
    ).pipe(Layer.provide(NodeFileSystem.layer))
    const response = await Effect.runPromise(
      serveLocalMedia([RENDERER])(videoRequest(undefined, 'long.mp4')).pipe(
        Effect.provide(observed)
      )
    )
    const reader = response.body?.getReader()
    await reader?.read()

    await reader?.cancel()

    await expect.poll(() => stopped).toBe(true)
  })
})
