import type { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { Effect, FileSystem, Path, Schema, Semaphore, Stream, SubscriptionRef } from 'effect'
import {
  DEFAULT_WORKSPACE_SETTINGS,
  type ProjectWorkspaceOverride,
  type WorkspaceDefaults,
  WorkspaceSettings,
  WorktreesFolder
} from './calls'

/** The saved `dia-worktrees` {@link WorkspaceSettings}: follow them and change them. */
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
  /** The folder new worktrees are created in: the saved folder, else `<dataDir>/trees`. */
  readonly worktreesFolder: Effect.Effect<string>
  /** The {@link WorktreesFolder} now, then after each change. */
  readonly followWorktreesFolder: Stream.Stream<WorktreesFolder>
  /**
   * Saves `folder`, a value decoded with `ChosenWorktreesFolder`, or clears it with null; a failed
   * write is logged and nothing changes.
   */
  readonly setWorktreesFolder: (folder: string | null) => Effect.Effect<void>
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
 * Opens the `dia-worktrees` settings kept in `<dataDir>/settings.json`. A missing file reads as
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

  const folderOf = (chosen: string | null) => chosen ?? path.join(dataDir, 'trees')

  return {
    follow: SubscriptionRef.changes(ref),
    worktreesFolder: SubscriptionRef.get(ref).pipe(
      Effect.map((settings) => folderOf(settings.worktreesFolder))
    ),
    followWorktreesFolder: SubscriptionRef.changes(ref).pipe(
      Stream.map((settings) => settings.worktreesFolder),
      Stream.changes,
      Stream.map((chosen) =>
        WorktreesFolder.make({ path: folderOf(chosen), chosen: chosen !== null })
      )
    ),
    setWorktreesFolder: (worktreesFolder) =>
      update((settings) => ({ ...settings, worktreesFolder })),
    setDefaults: (defaults) => update((settings) => ({ ...settings, defaults })),
    setProjectOverride: (projectId, override) =>
      update((settings) => withOverride(settings, projectId, override))
  }
})
