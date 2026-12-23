import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Path, type Scope, Stream } from 'effect'
import { FileHeader, type FilePart, MAX_FILE_SIZE } from './calls'
import { CHUNK_SIZE, readFile } from './read-file'

const live = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const inTempDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-files-' })
  return { fs, directory, file: (name: string) => path.join(directory, name) }
})

const textOf = (parts: ReadonlyArray<FilePart>): string =>
  parts.map((part) => (part._tag === 'FileText' ? part.text : '')).join('')

describe('readFile', () => {
  it.live('emits the header with the size and kind, then the text', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFileString(file('a.ts'), 'const a = 1\n')

        const parts = yield* Stream.runCollect(readFile(fs, file('a.ts')))

        assert.deepStrictEqual(parts[0], FileHeader.make({ size: 12, kind: 'text' }))
        assert.strictEqual(textOf(parts.slice(1)), 'const a = 1\n')
      })
    )
  )

  it.live('emits only the header for an empty file', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFileString(file('empty.txt'), '')

        const parts = yield* Stream.runCollect(readFile(fs, file('empty.txt')))

        assert.deepStrictEqual(parts, [FileHeader.make({ size: 0, kind: 'text' })])
      })
    )
  )

  it.live('decodes a character split across two chunks once, whole', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        const before = 'a'.repeat(CHUNK_SIZE - 1)
        yield* fs.writeFileString(file('split.txt'), `${before}€ end`)

        const parts = yield* Stream.runCollect(readFile(fs, file('split.txt')))

        assert.isAbove(parts.length, 2)
        assert.strictEqual(textOf(parts), `${before}€ end`)
      })
    )
  )

  it.live('emits only the header for an image', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFile(file('pixel.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))

        const parts = yield* Stream.runCollect(readFile(fs, file('pixel.png')))

        assert.deepStrictEqual(parts, [FileHeader.make({ size: 6, kind: 'image' })])
      })
    )
  )

  it.live('emits only the header for a video larger than the text and image cap', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFileString(file('run.webm'), '')
        yield* fs.truncate(file('run.webm'), MAX_FILE_SIZE + 1)

        const parts = yield* Stream.runCollect(readFile(fs, file('run.webm')))

        assert.deepStrictEqual(parts, [FileHeader.make({ size: 50_000_001, kind: 'video' })])
      })
    )
  )

  it.live('fails with FileIsBinary, emitting nothing, when the first chunk holds a NUL byte', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFile(file('a.bin'), new Uint8Array([0x41, 0x00, 0x42]))
        const emitted: Array<FilePart> = []

        const error = yield* readFile(fs, file('a.bin')).pipe(
          Stream.runForEach((part) => Effect.sync(() => emitted.push(part))),
          Effect.flip
        )

        assert.deepStrictEqual({ tag: error._tag, emitted }, { tag: 'FileIsBinary', emitted: [] })
      })
    )
  )

  it.live('fails with FileTooLarge and the size for a file one byte over the cap', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFileString(file('big.log'), '')
        yield* fs.truncate(file('big.log'), MAX_FILE_SIZE + 1)

        const error = yield* Stream.runCollect(readFile(fs, file('big.log'))).pipe(Effect.flip)

        assert.deepStrictEqual(
          { tag: error._tag, size: error._tag === 'FileTooLarge' ? error.size : undefined },
          { tag: 'FileTooLarge', size: 50_000_001 }
        )
      })
    )
  )

  it.live('reads a file of exactly the cap', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory
        yield* fs.writeFileString(file('cap.txt'), 'a'.repeat(CHUNK_SIZE))
        yield* fs.truncate(file('cap.txt'), MAX_FILE_SIZE)

        const header = yield* Stream.runHead(readFile(fs, file('cap.txt')))

        assert.deepStrictEqual(header._tag === 'Some' ? header.value : undefined, {
          _tag: 'FileHeader',
          size: 50_000_000,
          kind: 'text'
        })
      })
    )
  )

  it.live('fails with FileNotFound for a missing file', () =>
    live(
      Effect.gen(function* () {
        const { fs, file } = yield* inTempDirectory

        const error = yield* Stream.runCollect(readFile(fs, file('gone.ts'))).pipe(Effect.flip)

        assert.strictEqual(error._tag, 'FileNotFound')
      })
    )
  )

  it.live('fails with NotAFile for a directory', () =>
    live(
      Effect.gen(function* () {
        const { fs, directory } = yield* inTempDirectory

        const error = yield* Stream.runCollect(readFile(fs, directory)).pipe(Effect.flip)

        assert.strictEqual(error._tag, 'NotAFile')
      })
    )
  )
})
