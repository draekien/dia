import type { HostPluginContext } from '@dia/plugin'
import { Effect, FileSystem, Option, Schema } from 'effect'
import { SqlClient, type SqlError } from 'effect/sql'
import { ClearProjectsFolder, GetProjectsFolder, SetProjectsFolder } from './calls'

const Settings = Schema.fromJsonString(
  Schema.Struct({ projectsFolder: Schema.optional(Schema.String) })
)
const decodeSettings = Schema.decodeUnknownEffect(Settings)

/**
 * The folder the Add project picker opens in, kept in the plugin's database. `get` answers `None`
 * while none is set.
 */
export interface ProjectsFolder {
  readonly get: Effect.Effect<Option.Option<string>, SqlError.SqlError>
  readonly set: (folder: string) => Effect.Effect<void, SqlError.SqlError>
  readonly clear: Effect.Effect<void, SqlError.SqlError>
}

const folderInSettings = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem
  if (!(yield* fs.exists(path))) return Option.none<string>()
  const { projectsFolder } = yield* decodeSettings(yield* fs.readFileString(path))
  return Option.filter(Option.fromUndefinedOr(projectsFolder), (folder) => folder !== '')
})

/**
 * Opens the {@link ProjectsFolder} of the profile at `userData`. While the database holds no choice
 * yet, it first copies the folder stored in `<userData>/settings.json`, which is only read; a file
 * that is missing or cannot be read copies nothing. Call it after `workspaceMigrations`.
 */
export const openProjectsFolder = Effect.fnUntraced(function* (userData: string) {
  const sql = yield* SqlClient.SqlClient
  const row = sql<{ readonly folder: string | null }>`SELECT folder FROM projects_folder`

  const store = (folder: string | null) =>
    Effect.asVoid(sql`INSERT INTO projects_folder (id, folder) VALUES (1, ${folder})
      ON CONFLICT (id) DO UPDATE SET folder = excluded.folder`)

  if ((yield* row).length === 0) {
    const copied = yield* folderInSettings(`${userData}/settings.json`).pipe(
      Effect.catch((cause) =>
        Effect.logWarning('Could not read the projects folder of settings.json', { cause }).pipe(
          Effect.as(Option.none<string>())
        )
      )
    )
    if (Option.isSome(copied)) {
      yield* store(copied.value)
      yield* Effect.logInfo('Copied the projects folder from settings.json', {
        folder: copied.value
      })
    }
  }

  const projectsFolder: ProjectsFolder = {
    get: Effect.map(row, (rows) => Option.fromNullishOr(rows[0]?.folder)),
    set: (folder) =>
      store(folder).pipe(Effect.tap(Effect.logInfo('Stored the projects folder', { folder }))),
    clear: store(null).pipe(Effect.tap(Effect.logInfo('Cleared the projects folder')))
  }
  return projectsFolder
})

/** Serves the projects folder calls of `./calls` from `folder`. Call it once from the Host entry. */
export const serveProjectsFolder = Effect.fnUntraced(function* (
  ctx: HostPluginContext,
  folder: ProjectsFolder
) {
  yield* ctx.serve(GetProjectsFolder, () =>
    folder.get.pipe(Effect.map(Option.getOrNull), Effect.orDie)
  )
  yield* ctx.serve(SetProjectsFolder, ({ folder: chosen }) => folder.set(chosen).pipe(Effect.orDie))
  yield* ctx.serve(ClearProjectsFolder, () => folder.clear.pipe(Effect.orDie))
})
