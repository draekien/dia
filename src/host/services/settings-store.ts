import { SendMode } from '@shared/domain/message-queue'
import {
  EMPTY_MODEL_PREFERENCES,
  LegacyModelPreferences,
  type ModelPreferences
} from '@shared/domain/model-preferences'
import { UsageLimitResume } from '@shared/domain/parking'
import { ThemePreference } from '@shared/domain/theme'
import { TranscriptWidth } from '@shared/domain/transcript-width'
import { Context, Effect, FileSystem, Layer, Option, Result, Schema, Semaphore } from 'effect'

const Settings = Schema.Struct({
  theme: Schema.optional(ThemePreference),
  sendMode: Schema.optional(SendMode),
  transcriptWidth: Schema.optional(TranscriptWidth),
  usageLimitResume: Schema.optional(UsageLimitResume),
  projectsFolder: Schema.optional(Schema.String),
  pluginOverrides: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  adapters: Schema.optional(Schema.Record(Schema.String, LegacyModelPreferences))
})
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
const decodeSettings = Schema.decodeUnknownResult(Settings)
const encodeSettings = Schema.encodeSync(Schema.fromJsonString(Settings, { space: 2 }))

/**
 * Effect Context.Service for the app's persisted settings store.
 * Depend on this to read or update the user's colour-theme choice, default send mode, transcript
 * width, what dia does when a usage limit resets, the folder the Add project picker opens in
 * (`None` when unset), per-plugin source overrides (plugin name to source directory) and per-adapter model
 * preferences (adapter plugin name to {@link ModelPreferences}; empty when never set). Provide it via
 * {@link makeSettingsStoreLive}.
 */
export class SettingsStore extends Context.Service<
  SettingsStore,
  {
    readonly getTheme: () => Effect.Effect<Option.Option<ThemePreference>>
    readonly setTheme: (theme: ThemePreference) => Effect.Effect<void>
    readonly getSendMode: () => Effect.Effect<Option.Option<SendMode>>
    readonly setSendMode: (mode: SendMode) => Effect.Effect<void>
    readonly getTranscriptWidth: () => Effect.Effect<Option.Option<TranscriptWidth>>
    readonly setTranscriptWidth: (width: TranscriptWidth) => Effect.Effect<void>
    readonly getUsageLimitResume: () => Effect.Effect<Option.Option<UsageLimitResume>>
    readonly setUsageLimitResume: (mode: UsageLimitResume) => Effect.Effect<void>
    readonly getProjectsFolder: () => Effect.Effect<Option.Option<string>>
    readonly setProjectsFolder: (folder: string) => Effect.Effect<void>
    readonly clearProjectsFolder: () => Effect.Effect<void>
    readonly getPluginOverrides: () => Effect.Effect<Readonly<Record<string, string>>>
    readonly setPluginOverride: (name: string, path: string) => Effect.Effect<void>
    readonly clearPluginOverride: (name: string) => Effect.Effect<void>
    readonly getAdapterPreferences: (adapter: string) => Effect.Effect<ModelPreferences>
    readonly setAdapterPreferences: (
      adapter: string,
      preferences: ModelPreferences
    ) => Effect.Effect<void>
  }
>()('SettingsStore') {}

/**
 * Builds the live {@link SettingsStore} layer, persisting settings as JSON
 * under `<userDataPath>/settings.json`. Requires `FileSystem.FileSystem` in
 * the environment. Unreadable or malformed settings files are ignored
 * (treated as empty) rather than failing; write failures are logged, not thrown.
 * Writes are atomic, and concurrent setters never drop each other's change. Building it renames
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
        if (!exists) return {}

        const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => '{}'))
        const parsed = parseJson(raw)
        if (Result.isFailure(parsed)) {
          yield* Effect.logWarning('Ignoring unparseable settings file', { cause: parsed.failure })
          return {}
        }

        const decoded = decodeSettings(parsed.success)
        if (Result.isFailure(decoded)) {
          yield* Effect.logWarning('Ignoring malformed settings file', { issue: decoded.failure })
          return {}
        }
        return decoded.success
      })

      const write = Effect.fn('SettingsStore.write')(function* (settings: typeof Settings.Type) {
        yield* fs.writeFileString(tempPath, encodeSettings(settings)).pipe(
          Effect.andThen(fs.rename(tempPath, filePath)),
          Effect.catch((cause) => Effect.logError('Failed to persist settings', { cause }))
        )
      })

      const update = Effect.fn('SettingsStore.update')(function* (
        change: (settings: typeof Settings.Type) => typeof Settings.Type
      ) {
        yield* write(change(yield* read()))
      }, lock.withPermits(1))

      const getTheme = () =>
        read().pipe(Effect.map((settings) => Option.fromNullishOr(settings.theme)))

      const setTheme = (theme: ThemePreference) => update((settings) => ({ ...settings, theme }))

      const getSendMode = () =>
        read().pipe(Effect.map((settings) => Option.fromNullishOr(settings.sendMode)))

      const setSendMode = (sendMode: SendMode) => update((settings) => ({ ...settings, sendMode }))

      const getTranscriptWidth = () =>
        read().pipe(Effect.map((settings) => Option.fromNullishOr(settings.transcriptWidth)))

      const setTranscriptWidth = (transcriptWidth: TranscriptWidth) =>
        update((settings) => ({ ...settings, transcriptWidth }))

      const getUsageLimitResume = () =>
        read().pipe(Effect.map((settings) => Option.fromNullishOr(settings.usageLimitResume)))

      const setUsageLimitResume = (usageLimitResume: UsageLimitResume) =>
        update((settings) => ({ ...settings, usageLimitResume }))

      const getProjectsFolder = () =>
        read().pipe(
          Effect.map((settings) =>
            Option.filter(Option.fromNullishOr(settings.projectsFolder), (folder) => folder !== '')
          )
        )

      const setProjectsFolder = (projectsFolder: string) =>
        update((settings) => ({ ...settings, projectsFolder })).pipe(
          Effect.tap(Effect.logInfo('Stored the projects folder', { folder: projectsFolder }))
        )

      const clearProjectsFolder = () =>
        update(({ projectsFolder: _removed, ...settings }) => settings).pipe(
          Effect.tap(Effect.logInfo('Cleared the projects folder'))
        )

      const getPluginOverrides = () =>
        read().pipe(Effect.map((settings) => settings.pluginOverrides ?? {}))

      const setPluginOverride = (name: string, path: string) =>
        update((settings) => ({
          ...settings,
          pluginOverrides: { ...settings.pluginOverrides, [name]: path }
        }))

      const clearPluginOverride = (name: string) =>
        update((settings) => {
          const { [name]: _removed, ...rest } = settings.pluginOverrides ?? {}
          return { ...settings, pluginOverrides: rest }
        })

      const getAdapterPreferences = (adapter: string) =>
        read().pipe(
          Effect.map((settings) => settings.adapters?.[adapter] ?? EMPTY_MODEL_PREFERENCES)
        )

      const setAdapterPreferences = (adapter: string, preferences: ModelPreferences) =>
        update((settings) => ({
          ...settings,
          adapters: { ...settings.adapters, [adapter]: preferences }
        }))

      const settingsNow = yield* read()
      const pluginOverrides = renameKeys(settingsNow.pluginOverrides)
      const adapters = renameKeys(settingsNow.adapters)
      if (pluginOverrides !== settingsNow.pluginOverrides || adapters !== settingsNow.adapters) {
        yield* update((settings) => ({
          ...settings,
          pluginOverrides: renameKeys(settings.pluginOverrides),
          adapters: renameKeys(settings.adapters)
        }))
        yield* Effect.logInfo('Renamed settings keys to dia- plugin names', {
          pluginOverrides: Object.keys(pluginOverrides ?? {}),
          adapters: Object.keys(adapters ?? {})
        })
      }

      return {
        getTheme,
        setTheme,
        getSendMode,
        setSendMode,
        getTranscriptWidth,
        setTranscriptWidth,
        getUsageLimitResume,
        setUsageLimitResume,
        getProjectsFolder,
        setProjectsFolder,
        clearProjectsFolder,
        getPluginOverrides,
        setPluginOverride,
        clearPluginOverride,
        getAdapterPreferences,
        setAdapterPreferences
      }
    })
  )
