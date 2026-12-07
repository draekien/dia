import { Effect, FileSystem, Option, Path, Result, Schema } from 'effect'
import { type DetectedTerminalFont, FontSize } from './font'

const WindowsTerminalFont = Schema.Struct({
  face: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Finite)
})

const WindowsTerminalProfile = Schema.Struct({
  guid: Schema.optional(Schema.String),
  commandline: Schema.optional(Schema.String),
  font: Schema.optional(WindowsTerminalFont)
})
type WindowsTerminalProfile = typeof WindowsTerminalProfile.Type

const WindowsTerminalSettingsFile = Schema.fromJsonString(
  Schema.Struct({
    profiles: Schema.optional(
      Schema.Struct({
        defaults: Schema.optional(WindowsTerminalProfile),
        list: Schema.optional(Schema.Array(WindowsTerminalProfile))
      })
    )
  })
)

const WINDOWS_POWERSHELL_GUID = '{61c54bbd-c2c6-5271-96e7-009a87ff44bf}'
const POINTS_TO_CSS_PX = 4 / 3

const runsWindowsPowerShell = ({ guid, commandline }: WindowsTerminalProfile) =>
  guid?.toLowerCase() === WINDOWS_POWERSHELL_GUID ||
  (commandline?.toLowerCase().endsWith('powershell.exe') ?? false)

const familyOf = (face: string | undefined) => {
  const family = face?.trim() ?? ''
  return family === '' ? null : family
}

const sizeOf = (points: number | undefined) => {
  if (points === undefined) return null
  const px = Math.round(points * POINTS_TO_CSS_PX * 10) / 10
  return Schema.is(FontSize)(px) ? px : null
}

/**
 * The font that Windows Terminal's `settings.json`, given as `text`, sets for the Windows
 * PowerShell profile: each of face and size from that profile's `font`, else from
 * `profiles.defaults.font`, with the size converted from points to CSS px and rounded to one decimal. Succeeds with none when
 * neither sets a usable face or size; fails when `text` is not JSON of the documented shape.
 */
export const windowsTerminalFont = (
  text: string
): Result.Result<Option.Option<DetectedTerminalFont>, Schema.SchemaError> =>
  Result.map(Schema.decodeUnknownResult(WindowsTerminalSettingsFile)(text), ({ profiles }) => {
    const profile = profiles?.list?.find(runsWindowsPowerShell)?.font
    const defaults = profiles?.defaults?.font
    const family = familyOf(profile?.face) ?? familyOf(defaults?.face)
    const size = sizeOf(profile?.size) ?? sizeOf(defaults?.size)
    return family === null && size === null
      ? Option.none()
      : Option.some({ source: 'Windows Terminal' as const, family, size })
  })

const PACKAGES = [
  'Microsoft.WindowsTerminal_8wekyb3d8bbwe',
  'Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe'
]

const settingsFiles = (path: Path.Path, localAppData: string) => [
  ...PACKAGES.map((name) =>
    path.join(localAppData, 'Packages', name, 'LocalState', 'settings.json')
  ),
  path.join(localAppData, 'Microsoft', 'Windows Terminal', 'settings.json')
]

const readFirstExisting = Effect.fnUntraced(function* (files: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem
  for (const file of files) {
    const text = yield* fs.readFileString(file).pipe(
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error._tag === 'PlatformError' && error.reason._tag === 'NotFound',
        () => Effect.succeed(Option.none<string>())
      )
    )
    if (Option.isSome(text)) return Option.some({ file, text: text.value })
  }
  return Option.none<{ readonly file: string; readonly text: string }>()
})

/**
 * Reads the Windows Terminal font from the first `settings.json` that exists among the stable,
 * preview and unpackaged install locations under `localAppData` (`%LOCALAPPDATA%`). Succeeds with
 * none, logged at info, when `localAppData` is undefined, no file exists, or the file sets no font;
 * and with none, logged as a warning naming the file, when the file cannot be read or decoded.
 * Call it on Windows only.
 */
export const detectWindowsTerminalFont = Effect.fnUntraced(function* (
  localAppData: string | undefined
): Effect.fn.Return<Option.Option<DetectedTerminalFont>, never, FileSystem.FileSystem | Path.Path> {
  if (localAppData === undefined) {
    yield* Effect.logInfo('LOCALAPPDATA is not set; no Windows Terminal font is read')
    return Option.none()
  }
  const path = yield* Path.Path
  const files = settingsFiles(path, localAppData)
  const found = yield* readFirstExisting(files).pipe(
    Effect.catch((error) =>
      Effect.logWarning('Could not read the Windows Terminal settings', {
        error: error.message
      }).pipe(Effect.as(Option.none()))
    )
  )
  if (Option.isNone(found)) {
    yield* Effect.logInfo('No Windows Terminal settings were found', { files })
    return Option.none()
  }
  const { file, text } = found.value
  const decoded = windowsTerminalFont(text)
  if (Result.isFailure(decoded)) {
    yield* Effect.logWarning('Ignored Windows Terminal settings that do not parse', {
      file,
      error: decoded.failure.message
    })
    return Option.none()
  }
  yield* Effect.logInfo('Read the Windows Terminal font', {
    file,
    font: Option.getOrNull(decoded.success)
  })
  return decoded.success
})
