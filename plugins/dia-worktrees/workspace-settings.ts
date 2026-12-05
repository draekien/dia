import type { ProjectId } from '@dia/plugin'
import { Effect, FileSystem, Path, Schema, Semaphore, type Stream, SubscriptionRef } from 'effect'
import {
  DEFAULT_WORKSPACE_SETTINGS,
  type ProjectWorkspaceOverride,
  type WorkspaceDefaults,
  WorkspaceSettings
} from './calls'

/** The saved {@link WorkspaceSettings}: follow them and change them. */
export interface WorkspaceSettingsStore {
  /** The settings now, then after each change. */
  readonly follow: Stream.Stream<WorkspaceSettings>
  /** Saves dia's default; a failed write is logged and nothing changes. */
  readonly setDefaults: (defaults: WorkspaceDefaults) => Effect.Effect<void>
  /**
   * Saves project `projectId`'s override, or removes it when both fields are null; a failed write
   * is logged and nothing changes.
   */
  readonly setProjectOverride: (
    projectId: ProjectId,
    override: ProjectWorkspaceOverride
  ) => Effect.Effect<void>
}

const SettingsFile = Schema.fromJsonString(WorkspaceSettings)

const SETTINGS_FILE = 'settings.json'

const withOverride = (
  settings: WorkspaceSettings,
  projectId: ProjectId,
  override: ProjectWorkspaceOverride
): WorkspaceSettings => {
  const { [projectId]: _replaced, ...others } = settings.projects
  return {
    ...settings,
    projects:
      override.workspace === null && override.base === null
        ? others
        : { ...others, [projectId]: override }
  }
}

/**
 * Opens the new-thread workspace settings kept in `<dataDir>/settings.json`. A missing file reads as
 * {@link DEFAULT_WORKSPACE_SETTINGS} and logs at info; an undecodable one reads the same and logs a
 * warning. Call it once per plugin entry.
 */
export const makeWorkspaceSettings = Effect.fnUntraced(function* (
  dataDir: string
): Effect.fn.Return<WorkspaceSettingsStore, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(dataDir, SETTINGS_FILE)

  const read = fs.readFileString(file).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(SettingsFile)),
    Effect.catch((error) =>
      error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
        ? Effect.logInfo('No workspace settings are saved; using the defaults', { file }).pipe(
            Effect.as(DEFAULT_WORKSPACE_SETTINGS)
          )
        : Effect.logWarning('Ignored unreadable workspace settings', {
            file,
            error: error.message
          }).pipe(Effect.as(DEFAULT_WORKSPACE_SETTINGS))
    )
  )

  const ref = yield* SubscriptionRef.make(yield* read)
  const lock = yield* Semaphore.make(1)

  const update = (change: (settings: WorkspaceSettings) => WorkspaceSettings) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = change(yield* SubscriptionRef.get(ref))
        yield* fs.writeFileString(file, Schema.encodeSync(SettingsFile)(next))
        yield* SubscriptionRef.set(ref, next)
        yield* Effect.logInfo('Changed the workspace settings', next)
      }).pipe(
        Effect.catch((error) =>
          Effect.logError('Could not save the workspace settings', { file, error: error.message })
        )
      )
    )

  return {
    follow: SubscriptionRef.changes(ref),
    setDefaults: (defaults) => update((settings) => ({ ...settings, defaults })),
    setProjectOverride: (projectId, override) =>
      update((settings) => withOverride(settings, projectId, override))
  }
})
