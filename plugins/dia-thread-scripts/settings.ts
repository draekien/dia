import type { ProjectId } from '@dia/plugin'
import { Effect, FileSystem, Path, Schema, Semaphore, Stream, SubscriptionRef } from 'effect'
import { EMPTY_THREAD_SCRIPTS_SETTINGS, type ProjectScripts, ThreadScriptsSettings } from './calls'

/** The saved thread scripts of every project: read, follow and change them. */
export interface ScriptSettingsStore {
  /** Project `projectId`'s scripts now; an empty list when it has none. */
  readonly scriptsOf: (projectId: ProjectId) => Effect.Effect<ProjectScripts>
  /** Project `projectId`'s scripts now, then after each change to them. */
  readonly follow: (projectId: ProjectId) => Stream.Stream<ProjectScripts>
  /** Saves project `projectId`'s scripts; an empty list removes them. A failed write is logged. */
  readonly save: (projectId: ProjectId, scripts: ProjectScripts) => Effect.Effect<void>
}

const SettingsFile = Schema.fromJsonString(ThreadScriptsSettings)

const SETTINGS_FILE = 'settings.json'

const NO_SCRIPTS: ProjectScripts = []

const withScripts = (
  settings: ThreadScriptsSettings,
  projectId: ProjectId,
  scripts: ProjectScripts
): ThreadScriptsSettings => {
  const { [projectId]: _replaced, ...others } = settings.projects
  return { projects: scripts.length === 0 ? others : { ...others, [projectId]: scripts } }
}

/**
 * Opens the thread scripts kept in `<dataDir>/settings.json`. A missing file reads as no scripts
 * and logs at info; an undecodable one reads the same and logs a warning. Call it once per plugin
 * entry.
 */
export const makeScriptSettings = Effect.fnUntraced(function* (
  dataDir: string
): Effect.fn.Return<ScriptSettingsStore, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(dataDir, SETTINGS_FILE)

  const read = fs.readFileString(file).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(SettingsFile)),
    Effect.catch((error) =>
      error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
        ? Effect.logInfo('No thread scripts are saved', { file }).pipe(
            Effect.as(EMPTY_THREAD_SCRIPTS_SETTINGS)
          )
        : Effect.logWarning('Ignored unreadable thread scripts settings', {
            file,
            error: error.message
          }).pipe(Effect.as(EMPTY_THREAD_SCRIPTS_SETTINGS))
    )
  )

  const ref = yield* SubscriptionRef.make(yield* read)
  const lock = yield* Semaphore.make(1)
  const projectScripts = (settings: ThreadScriptsSettings, projectId: ProjectId) =>
    settings.projects[projectId] ?? NO_SCRIPTS

  const save = (projectId: ProjectId, scripts: ProjectScripts) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = withScripts(yield* SubscriptionRef.get(ref), projectId, scripts)
        yield* fs.writeFileString(file, yield* Schema.encodeEffect(SettingsFile)(next))
        yield* SubscriptionRef.set(ref, next)
        yield* Effect.logInfo("Saved a project's thread scripts", {
          projectId,
          scripts: scripts.length
        })
      }).pipe(
        Effect.catch((error) =>
          Effect.logError('Could not save the thread scripts', { file, error: error.message })
        )
      )
    )

  return {
    scriptsOf: (projectId) =>
      Effect.map(SubscriptionRef.get(ref), (settings) => projectScripts(settings, projectId)),
    follow: (projectId) =>
      SubscriptionRef.changes(ref).pipe(
        Stream.map((settings) => projectScripts(settings, projectId)),
        Stream.changes
      ),
    save
  }
})
