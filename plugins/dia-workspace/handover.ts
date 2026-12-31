import { Clock, Effect, FileSystem } from 'effect'
import { SqlClient } from 'effect/sql'

const LEGACY_TABLES = [
  'projects',
  'agents',
  'agent_worktrees',
  'agent_sessions',
  'workspace_state',
  'import_resolutions'
] as const

const copyRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const present = yield* sql<{ readonly name: string }>`SELECT name FROM host.sqlite_master
    WHERE type = 'table' AND name IN ${sql.in(LEGACY_TABLES)}`
  if (present.length < LEGACY_TABLES.length) {
    yield* Effect.logInfo('host.db holds no workspace to copy', {
      tables: present.map((row) => row.name)
    })
    return { projects: 0, tabs: 0 }
  }
  const changedRows = Effect.map(
    sql<{ readonly count: number }>`SELECT changes() AS count`,
    (rows) => rows[0]?.count ?? 0
  )
  yield* sql`INSERT INTO main.projects
    (project_id, position, directory, directory_key, display_name, is_git_repo, owner)
    SELECT project_id, position, directory, directory_key, display_name, is_git_repo, owner
    FROM host.projects`
  const projects = yield* changedRows
  yield* sql`INSERT INTO main.agents
    (agent_id, project_id, position, name, cwd, model, thinking_level, permission_mode,
      archived_at, owner, backend)
    SELECT agent_id, project_id, position, name, cwd, model, thinking_level, permission_mode,
      archived_at, owner, backend
    FROM host.agents`
  const tabs = yield* changedRows
  yield* sql`INSERT INTO main.agent_worktrees (agent_id, path, branch, source_repo)
    SELECT agent_id, path, branch, source_repo FROM host.agent_worktrees`
  yield* sql`INSERT INTO main.agent_sessions (session_id, agent_id, started_at, superseded_at)
    SELECT session_id, agent_id, started_at, superseded_at FROM host.agent_sessions`
  yield* sql`INSERT INTO main.workspace_state (id, visible_agent)
    SELECT id, visible_agent FROM host.workspace_state`
  yield* sql`INSERT INTO main.import_resolutions (agent_id, resolution, resolved_at)
    SELECT agent_id, resolution, resolved_at FROM host.import_resolutions`
  return { projects, tabs }
})

const markDone = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO handover ${sql.insert({ id: 1, copied_at: yield* Clock.currentTimeMillis })}`
})

const copyFrom = (hostDatabase: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`ATTACH DATABASE ${hostDatabase} AS host`
    const copied = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const counts = yield* copyRows
          yield* markDone
          return counts
        })
      )
      .pipe(Effect.ensuring(Effect.ignore(sql`DETACH DATABASE host`)))
    yield* Effect.logInfo('Copied the workspace from host.db', { hostDatabase, ...copied })
  })

/**
 * Copies the projects, tabs, worktrees, sessions, visible tab and import resolutions the kernel
 * stored in the `host.db` at `hostDatabase` into the plugin's database, once: it does nothing when
 * the plugin's `handover` row exists, and it writes that row in the same transaction as the copy.
 * Rows are copied unchanged, including rows that do not decode. `host.db` is only read. A missing
 * file or missing tables copy nothing and still mark the handover done. Call it after the plugin's
 * migrations and before the store is built. Fails when the copy fails, leaving nothing copied, so
 * a later start retries it.
 */
export const handOverFromHostDatabase = Effect.fn('Workspace.handOver')(function* (
  hostDatabase: string
) {
  const sql = yield* SqlClient.SqlClient
  const done = yield* sql<{ readonly id: number }>`SELECT id FROM handover`
  if (done.length > 0) {
    yield* Effect.logDebug('The workspace was already copied from host.db')
    return
  }
  const fs = yield* FileSystem.FileSystem
  if (!(yield* fs.exists(hostDatabase))) {
    yield* Effect.logInfo('No host.db to copy the workspace from', { hostDatabase })
    return yield* markDone
  }
  yield* copyFrom(hostDatabase)
})
