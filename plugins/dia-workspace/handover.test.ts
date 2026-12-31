import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, type Scope } from 'effect'
import { SqlClient } from 'effect/sql'
import { openDatabase } from '../../src/host/services/database'
import { kernelMigrations } from '../../src/host/services/kernel-migrations'
import { handOverFromHostDatabase } from './handover'
import { workspaceMigrations } from './migrations'

const TABLES = [
  'projects',
  'agents',
  'agent_worktrees',
  'agent_sessions',
  'workspace_state',
  'import_resolutions'
]

const PROJECT = '55555555-5555-4555-8555-555555555555'
const READABLE = '11111111-1111-4111-8111-111111111111'
const UNREADABLE = '22222222-2222-4222-8222-222222222222'

const agentRow = (agentId: string, position: number, thinkingLevel: string) => ({
  agent_id: agentId,
  project_id: PROJECT,
  position,
  name: `agent-${position}`,
  cwd: '/repo',
  model: 'm',
  thinking_level: thinkingLevel,
  permission_mode: 'default',
  archived_at: null,
  owner: null,
  backend: 'other'
})

const legacyHostDatabase = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* openDatabase(`${dir}/host.db`, kernelMigrations)
    yield* sql`INSERT INTO projects ${sql.insert({
      project_id: PROJECT,
      position: 0,
      directory: '/repo',
      directory_key: '/repo',
      display_name: 'repo',
      is_git_repo: 1,
      owner: 'sample-plugin'
    })}`
    yield* sql`INSERT INTO agents ${sql.insert(agentRow(READABLE, 0, 'high'))}`
    yield* sql`INSERT INTO agents ${sql.insert(agentRow(UNREADABLE, 1, 'not-a-level'))}`
    yield* sql`INSERT INTO agent_worktrees ${sql.insert({
      agent_id: READABLE,
      path: '/wt/a',
      branch: 'dia/a',
      source_repo: '/repo'
    })}`
    yield* sql`INSERT INTO agent_sessions ${sql.insert({
      session_id: 's-1',
      agent_id: READABLE,
      started_at: 5,
      superseded_at: null
    })}`
    yield* sql`INSERT INTO workspace_state ${sql.insert({ id: 1, visible_agent: READABLE })}`
    yield* sql`INSERT INTO import_resolutions ${sql.insert({
      agent_id: 'skipped',
      resolution: 'discarded',
      resolved_at: 7
    })}`
    return sql
  })

const rowsOf = (sql: SqlClient.SqlClient) =>
  Effect.forEach(TABLES, (table) => sql`SELECT * FROM ${sql(table)} ORDER BY rowid`)

const openPluginDatabase = (dir: string) => openDatabase(`${dir}/data.db`, workspaceMigrations)

const handOver = (dir: string, sql: SqlClient.SqlClient) =>
  handOverFromHostDatabase(`${dir}/host.db`).pipe(Effect.provideService(SqlClient.SqlClient, sql))

const inTempDir = <A, E>(
  body: (dir: string) => Effect.Effect<A, E, FileSystem.FileSystem | Scope.Scope>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-workspace-handover-' })
    return yield* body(dir)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe('handOverFromHostDatabase', () => {
  it.effect('copies every workspace row unchanged, an unreadable one included', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const host = yield* legacyHostDatabase(dir)
        const sql = yield* openPluginDatabase(dir)

        yield* handOver(dir, sql)

        const copied = yield* rowsOf(sql)
        assert.deepStrictEqual(copied, yield* rowsOf(host))
        assert.deepStrictEqual(
          copied.map((rows) => rows.length),
          [1, 2, 1, 1, 1, 1]
        )
      })
    )
  )

  it.effect('copies once, so a later start keeps what the plugin changed', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        yield* legacyHostDatabase(dir)
        const sql = yield* openPluginDatabase(dir)
        yield* handOver(dir, sql)
        yield* sql`DELETE FROM agents WHERE agent_id = ${UNREADABLE}`

        yield* handOver(dir, sql)

        assert.deepStrictEqual(yield* sql`SELECT agent_id FROM agents`, [{ agent_id: READABLE }])
      })
    )
  )
})
