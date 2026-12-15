import { Effect, FileSystem, Path, Schema, Semaphore, type Stream, SubscriptionRef } from 'effect'
import { CheckoutSyncSettings, DEFAULT_CHECKOUT_SYNC_SETTINGS } from './calls'

/** The saved checkout sync settings: read, follow and change them. */
export interface SyncSettings {
  /** The settings now. */
  readonly get: Effect.Effect<CheckoutSyncSettings>
  /** The settings now, then after each successful save. */
  readonly changes: Stream.Stream<CheckoutSyncSettings>
  /** Writes `settings` and makes them current. A failed write is logged and the old settings stay. */
  readonly save: (settings: CheckoutSyncSettings) => Effect.Effect<void>
}

const SettingsFile = Schema.fromJsonString(CheckoutSyncSettings)

const SETTINGS_FILE = 'settings.json'

/**
 * Opens the checkout sync settings kept in `<dataDir>/settings.json`. A missing file reads as
 * {@link DEFAULT_CHECKOUT_SYNC_SETTINGS} and logs at info; an undecodable one reads the same and
 * logs a warning. Call it once per plugin entry.
 */
export const makeSyncSettings = Effect.fnUntraced(function* (
  dataDir: string
): Effect.fn.Return<SyncSettings, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(dataDir, SETTINGS_FILE)

  const read = fs.readFileString(file).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(SettingsFile)),
    Effect.catch((error) =>
      error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
        ? Effect.logInfo('No checkout sync settings are saved', { file }).pipe(
            Effect.as(DEFAULT_CHECKOUT_SYNC_SETTINGS)
          )
        : Effect.logWarning('Ignored unreadable checkout sync settings', {
            file,
            error: error.message
          }).pipe(Effect.as(DEFAULT_CHECKOUT_SYNC_SETTINGS))
    )
  )

  const ref = yield* SubscriptionRef.make(yield* read)
  const lock = yield* Semaphore.make(1)

  const save = (settings: CheckoutSyncSettings) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        yield* fs.writeFileString(file, yield* Schema.encodeEffect(SettingsFile)(settings))
        yield* SubscriptionRef.set(ref, settings)
        yield* Effect.logInfo('Saved the checkout sync settings', {
          schedule: settings.schedule._tag
        })
      }).pipe(
        Effect.catch((error) =>
          Effect.logError('Could not save the checkout sync settings', {
            file,
            error: error.message
          })
        )
      )
    )

  return { get: SubscriptionRef.get(ref), changes: SubscriptionRef.changes(ref), save }
})
