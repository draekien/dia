import { Data, Effect, Option, Schema } from 'effect'

class StoredSettingsUnavailable extends Data.TaggedError('StoredSettingsUnavailable')<{
  readonly cause: unknown
}> {}

/**
 * The value of `localStorage[key]`, for a setting that `settings.json` held under `name` before
 * the renderer owned it. While the key is absent it is first copied from there; a value chosen
 * while the copy runs is kept. Succeeds with none when neither holds a value that `schema`
 * decodes, or the stored settings cannot be read, in which case nothing is written and the next
 * call asks again.
 */
export const copyStoredSetting = Effect.fn('copyStoredSetting')(function* <A extends string>(
  key: string,
  name: string,
  schema: Schema.Codec<A, string>
) {
  const decode = Schema.decodeUnknownOption(schema)
  if (localStorage.getItem(key) === null) {
    const copied = yield* Effect.tryPromise({
      try: () => window.dia.storedSettings(),
      catch: (cause) => new StoredSettingsUnavailable({ cause })
    }).pipe(
      Effect.map((settings) => decode(settings[name])),
      Effect.catch((error) =>
        Effect.logWarning('Could not read the stored settings', { key, cause: error.cause }).pipe(
          Effect.as(Option.none<A>())
        )
      )
    )
    if (Option.isSome(copied) && localStorage.getItem(key) === null) {
      localStorage.setItem(key, copied.value)
      yield* Effect.logInfo('Copied a setting into localStorage', { key, value: copied.value })
    }
  }
  return decode(localStorage.getItem(key))
})
