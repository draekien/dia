import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Path } from 'effect'
import { DEFAULT_CHECKOUT_SYNC_SETTINGS, SyncEvery, SyncOff } from './calls'
import { makeSyncSettings } from './settings'

const dataDir = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: 'dia-checkout-sync-settings-' })
)

describe('makeSyncSettings', () => {
  it.live('reads the default, every 5 minutes, when nothing is saved', () =>
    Effect.gen(function* () {
      const settings = yield* makeSyncSettings(yield* dataDir)

      assert.deepStrictEqual(yield* settings.get, {
        schedule: SyncEvery.make({ minutes: 5 })
      })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('reads a saved schedule after the store is opened again', () =>
    Effect.gen(function* () {
      const directory = yield* dataDir
      const first = yield* makeSyncSettings(directory)
      yield* first.save({ schedule: SyncOff.make({}) })

      const reopened = yield* makeSyncSettings(directory)

      assert.deepStrictEqual(yield* reopened.get, { schedule: SyncOff.make({}) })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('reads the default when the saved file cannot be decoded', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* dataDir
      yield* fs.writeFileString(
        path.join(directory, 'settings.json'),
        '{"schedule":{"_tag":"SyncEvery","minutes":7}}'
      )

      const settings = yield* makeSyncSettings(directory)

      assert.deepStrictEqual(yield* settings.get, DEFAULT_CHECKOUT_SYNC_SETTINGS)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live('keeps the old schedule when the write fails', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* dataDir
      const settings = yield* makeSyncSettings(directory)
      yield* fs.makeDirectory(path.join(directory, 'settings.json'))

      yield* settings.save({ schedule: SyncOff.make({}) })

      assert.deepStrictEqual(yield* settings.get, DEFAULT_CHECKOUT_SYNC_SETTINGS)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
