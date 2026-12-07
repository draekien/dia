import {
  Effect,
  FileSystem,
  Option,
  Path,
  Schema,
  Semaphore,
  type Stream,
  SubscriptionRef
} from 'effect'
import {
  type DetectedTerminalFont,
  NO_TERMINAL_FONT_SETTINGS,
  TerminalFontSetting,
  type TerminalFontSettings
} from './font'

/** The terminal font settings: follow them and save the Settings › Terminals font. */
export interface TerminalFontStore {
  /** The settings now, then after each save. */
  readonly follow: Stream.Stream<TerminalFontSettings>
  /** Saves `setting`; a failed write is logged and nothing changes. */
  readonly set: (setting: TerminalFontSetting) => Effect.Effect<void>
}

const SettingFile = Schema.fromJsonString(TerminalFontSetting)

const SETTINGS_FILE = 'settings.json'

/**
 * Opens the terminal font setting kept in `<dataDir>/settings.json`, paired with `detected`, the
 * font found in another terminal's settings. A missing file reads as no setting and logs at info;
 * an undecodable one reads the same and logs a warning. Call it once per plugin entry.
 */
export const makeTerminalFontSettings = Effect.fnUntraced(function* (
  dataDir: string,
  detected: Option.Option<DetectedTerminalFont>
): Effect.fn.Return<TerminalFontStore, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(dataDir, SETTINGS_FILE)

  const setting = yield* fs.readFileString(file).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(SettingFile)),
    Effect.catch((error) =>
      error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
        ? Effect.logInfo('No terminal font is saved', { file }).pipe(
            Effect.as(NO_TERMINAL_FONT_SETTINGS.setting)
          )
        : Effect.logWarning('Ignored an unreadable terminal font setting', {
            file,
            error: error.message
          }).pipe(Effect.as(NO_TERMINAL_FONT_SETTINGS.setting))
    )
  )

  const ref = yield* SubscriptionRef.make<TerminalFontSettings>({
    setting,
    detected: Option.getOrNull(detected)
  })

  const lock = yield* Semaphore.make(1)

  const set = (next: TerminalFontSetting) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        yield* fs.writeFileString(file, Schema.encodeSync(SettingFile)(next))
        yield* SubscriptionRef.update(ref, (settings) => ({ ...settings, setting: next }))
        yield* Effect.logInfo('Saved the terminal font', next)
      }).pipe(
        Effect.catch((error) =>
          Effect.logError('Could not save the terminal font', { file, error: error.message })
        )
      )
    )

  return { follow: SubscriptionRef.changes(ref), set }
})
