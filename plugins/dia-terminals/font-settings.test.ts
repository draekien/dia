import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Option, type Path, Stream } from 'effect'
import type { DetectedTerminalFont, TerminalFontSettings } from './font'
import { makeTerminalFontSettings } from './font-settings'

const DETECTED: DetectedTerminalFont = { source: 'Windows Terminal', family: 'Fisa Code', size: 16 }

const inTempDir = <A, E>(
  body: (dir: string) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped({ directory: '.', prefix: 'dia-terminal-font-' })
    return yield* body(dir)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const current = (follow: Stream.Stream<TerminalFontSettings>) =>
  Stream.runHead(follow).pipe(Effect.map(Option.getOrUndefined))

describe('makeTerminalFontSettings', () => {
  it.effect('reads no setting beside the detected font when no file is saved', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const store = yield* makeTerminalFontSettings(dir, Option.some(DETECTED))

        assert.deepStrictEqual(yield* current(store.follow), {
          setting: { family: null, size: null },
          detected: DETECTED
        })
      })
    )
  )

  it.effect('reads no setting when the file does not decode', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.writeFileString(`${dir}/settings.json`, '{"family":"","size":500}')

        const store = yield* makeTerminalFontSettings(dir, Option.none())

        assert.deepStrictEqual(yield* current(store.follow), {
          setting: { family: null, size: null },
          detected: null
        })
      })
    )
  )

  it.effect('reads a saved setting in a store reopened on the same directory', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const first = yield* makeTerminalFontSettings(dir, Option.none())
        yield* first.set({ family: 'JetBrainsMono Nerd Font', size: 14 })

        const reopened = yield* makeTerminalFontSettings(dir, Option.some(DETECTED))

        assert.deepStrictEqual(yield* current(reopened.follow), {
          setting: { family: 'JetBrainsMono Nerd Font', size: 14 },
          detected: DETECTED
        })
      })
    )
  )

  it.effect('emits the new setting to a follower after a save', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const store = yield* makeTerminalFontSettings(dir, Option.some(DETECTED))
        yield* store.set({ family: null, size: 20 })

        assert.deepStrictEqual((yield* current(store.follow))?.setting, {
          family: null,
          size: 20
        })
      })
    )
  )
})
