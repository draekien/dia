import { Effect } from 'effect'
import { SqlClient } from 'effect/sql'

const runEach = (statements: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    for (const statement of statements) yield* sql.unsafe(statement)
  })

const workspaceTables = runEach([
  `CREATE TABLE projects (
    project_id    TEXT    PRIMARY KEY,
    position      INTEGER NOT NULL,
    directory     TEXT    NOT NULL,
    directory_key TEXT    NOT NULL UNIQUE,
    display_name  TEXT    NOT NULL,
    is_git_repo   INTEGER NOT NULL CHECK (is_git_repo IN (0, 1)),
    owner         TEXT
  )`,
  `CREATE TABLE agents (
    agent_id        TEXT    PRIMARY KEY,
    project_id      TEXT    NOT NULL REFERENCES projects ON DELETE CASCADE,
    position        INTEGER NOT NULL,
    name            TEXT    NOT NULL,
    cwd             TEXT    NOT NULL,
    model           TEXT    NOT NULL,
    thinking_level  TEXT    NOT NULL,
    permission_mode TEXT    NOT NULL,
    archived_at     INTEGER,
    owner           TEXT,
    backend         TEXT    NOT NULL DEFAULT 'dia-claude-code'
  )`,
  `CREATE TABLE agent_worktrees (
    agent_id    TEXT PRIMARY KEY REFERENCES agents ON DELETE CASCADE,
    path        TEXT NOT NULL UNIQUE,
    branch      TEXT NOT NULL,
    source_repo TEXT NOT NULL
  )`,
  `CREATE TABLE agent_sessions (
    session_id    TEXT    PRIMARY KEY,
    agent_id      TEXT    NOT NULL REFERENCES agents ON DELETE CASCADE,
    started_at    INTEGER NOT NULL,
    superseded_at INTEGER
  )`,
  `CREATE UNIQUE INDEX agent_sessions_one_current
    ON agent_sessions (agent_id) WHERE superseded_at IS NULL`,
  `CREATE TABLE workspace_state (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    visible_agent TEXT REFERENCES agents ON DELETE SET NULL
  )`,
  `CREATE TABLE import_resolutions (
    agent_id    TEXT    PRIMARY KEY,
    resolution  TEXT    NOT NULL CHECK (resolution IN ('imported', 'discarded')),
    resolved_at INTEGER NOT NULL
  )`,
  `CREATE TABLE handover (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    copied_at INTEGER NOT NULL
  )`
])

const projectsFolderTable = runEach([
  `CREATE TABLE projects_folder (
    id     INTEGER PRIMARY KEY CHECK (id = 1),
    folder TEXT
  )`
])

/**
 * The migrations of the plugin's `data.db`, keyed `<id>_<name>`; pass them to `ctx.database`. Add
 * a migration as a new key; never change an applied one.
 */
export const workspaceMigrations = {
  '1_tables': workspaceTables,
  '2_projects_folder': projectsFolderTable
}
