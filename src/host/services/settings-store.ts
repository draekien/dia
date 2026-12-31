import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  Semaphore
} from 'effect'

const Settings = Schema.Struct({
  projectsFolder: Schema.optional(Schema.String),
  pluginOverrides: Schema.optional(Schema.Record(Schema.String, Schema.String))
})
const RawSettings = Schema.Record(Schema.String, Schema.Unknown)
type RawSettings = typeof RawSettings.Type
const RENAMED_PLUGINS: ReadonlyArray<readonly [string, string]> = [
  ...[
    'adapters',
    'agent-definitions',
    'chat',
    'claude-code',
    'claude-code-settings',
    'command-palette',
    'example',
    'issues',
    'layout',
    'mcp',
    'meta',
    'notifications',
    'settings',
    'skills',
    'worktrees'
  ].map((name) => [name, `dia-${name}`] as const),
  ['agent-overview', 'dia-threads'],
  ['dia-agent-overview', 'dia-threads']
]

const renameKeys = <A>(
  record: Readonly<Record<string, A>> | undefined
): Readonly<Record<string, A>> | undefined => {
  if (record === undefined) return undefined
  const renamed: Record<string, A> = { ...record }
  let changed = false
  for (const [from, to] of RENAMED_PLUGINS) {
    const value = renamed[from]
    if (value === undefined || to in renamed) continue
    renamed[to] = value
    delete renamed[from]
    changed = true
  }
  return changed ? renamed : record
}

const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))
const decodeRawSettings = Schema.decodeUnknownResult(RawSettings)
const decodeSettings = Schema.decodeUnknownResult(Settings)
const encodeRawSettings = Schema.encodeSync(Schema.fromJsonString(RawSettings, { space: 2 }))

const NO_SETTINGS: { readonly raw: RawSettings; readonly settings: typeof Settings.Type } = {
  raw: {},
  settings: {}
}

/**
 * Effect Context.Service for the app's persisted settings store.
 * Depend on this to read or update the folder the Add project picker opens in (`None` when unset)
 * and per-plugin source overrides (plugin name to source directory), and to read every other key
 * of the file except `pluginOverrides` with `getStoredSettings`, which answers an empty record
 * when the file cannot be read. Provide it via {@link makeSettingsStoreLive}.
 */
export class SettingsStore extends Context.Service<
  SettingsStore,
  {
    readonly getStoredSettings: () => Effect.Effect<Readonly<Record<string, unknown>>>
    readonly getProjectsFolder: () => Effect.Effect<Option.Option<string>>
    readonly setProjectsFolder: (folder: string) => Effect.Effect<void>
    readonly clearProjectsFolder: () => Effect.Effect<void>
    readonly getPluginOverrides: () => Effect.Effect<Readonly<Record<string, string>>>
    readonly setPluginOverride: (name: string, path: string) => Effect.Effect<void>
    readonly clearPluginOverride: (name: string) => Effect.Effect<void>
  }
>()('SettingsStore') {}

/**
 * Builds the live {@link SettingsStore} layer, persisting settings as JSON
 * under `<userDataPath>/settings.json`. Requires `FileSystem.FileSystem` in
 * the environment. Unreadable or malformed settings files are ignored
 * (treated as empty) rather than failing; write failures are logged, not thrown.
 * Writes are atomic, and concurrent setters never drop each other's change. A write keeps the value of
 * every key of the file that the setter does not change, including keys the store does not know. Building it renames
 * each `pluginOverrides` and `adapters` key named after a first-party plugin before ADR-0077
 * (for example `claude-code`) to its `dia-` name, unless the `dia-` key already exists.
 */
export const makeSettingsStoreLive = (userDataPath: string) =>
  Layer.effect(
    SettingsStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const filePath = `${userDataPath}/settings.json`
      const tempPath = `${filePath}.tmp`
      const lock = yield* Semaphore.make(1)

      const read = Effect.fn('SettingsStore.read')(function* () {
        const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false))
        if (!exists) return NO_SETTINGS

        const text = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => '{}'))
        const parsed = parseJson(text)
        if (Result.isFailure(parsed)) {
          yield* Effect.logWarning('Ignoring unparseable settings file', { cause: parsed.failure })
          return NO_SETTINGS
        }

        const decoded = Result.all({
          raw: decodeRawSettings(parsed.success),
          settings: decodeSettings(parsed.success)
        })
        if (Result.isFailure(decoded)) {
          yield* Effect.logWarning('Ignoring malformed settings file', { issue: decoded.failure })
          return NO_SETTINGS
        }
        return decoded.success
      })

      const readSettings = () => read().pipe(Effect.map(({ settings }) => settings))

      const write = Effect.fn('SettingsStore.write')(function* (raw: RawSettings) {
        yield* fs.writeFileString(tempPath, encodeRawSettings(raw)).pipe(
          Effect.andThen(fs.rename(tempPath, filePath)),
          Effect.catch((cause) => Effect.logError('Failed to persist settings', { cause }))
        )
      })

      const update = Effect.fn('SettingsStore.update')(function* (
        change: (current: { raw: RawSettings; settings: typeof Settings.Type }) => RawSettings
      ) {
        const current = yield* read()
        yield* write({ ...current.raw, ...change(current) })
      }, lock.withPermits(1))

      const getStoredSettings = () =>
        read().pipe(
          Effect.map(({ raw }) => {
            const { pluginOverrides: _overrides, ...stored } = raw
            return stored
          })
        )

      const getProjectsFolder = () =>
        readSettings().pipe(
          Effect.map((settings) =>
            Option.filter(Option.fromNullishOr(settings.projectsFolder), (folder) => folder !== '')
          )
        )

      const setProjectsFolder = (projectsFolder: string) =>
        update(() => ({ projectsFolder })).pipe(
          Effect.tap(Effect.logInfo('Stored the projects folder', { folder: projectsFolder }))
        )

      const clearProjectsFolder = () =>
        update(() => ({ projectsFolder: undefined })).pipe(
          Effect.tap(Effect.logInfo('Cleared the projects folder'))
        )

      const getPluginOverrides = () =>
        readSettings().pipe(Effect.map((settings) => settings.pluginOverrides ?? {}))

      const setPluginOverride = (name: string, path: string) =>
        update(({ settings }) => ({
          pluginOverrides: { ...settings.pluginOverrides, [name]: path }
        }))

      const clearPluginOverride = (name: string) =>
        update(({ settings }) => {
          const { [name]: _removed, ...rest } = settings.pluginOverrides ?? {}
          return { pluginOverrides: rest }
        })

      const renamedKeys = ({ raw, settings }: typeof NO_SETTINGS): RawSettings => {
        const pluginOverrides = renameKeys(settings.pluginOverrides)
        const adapters = Predicate.isObject(raw.adapters) ? renameKeys(raw.adapters) : raw.adapters
        return {
          ...(pluginOverrides === settings.pluginOverrides ? {} : { pluginOverrides }),
          ...(adapters === raw.adapters ? {} : { adapters })
        }
      }

      const renamed = renamedKeys(yield* read())
      if (Object.keys(renamed).length > 0) {
        yield* update(renamedKeys)
        yield* Effect.logInfo('Renamed settings keys to dia- plugin names', {
          keys: Object.keys(renamed)
        })
      }

      return {
        getStoredSettings,
        getProjectsFolder,
        setProjectsFolder,
        clearProjectsFolder,
        getPluginOverrides,
        setPluginOverride,
        clearPluginOverride
      }
    })
  )
