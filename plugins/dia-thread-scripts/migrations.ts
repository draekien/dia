import type { PluginMigrations } from '@dia/plugin'
import { Effect } from 'effect'
import { SqlClient } from 'effect/sql'

const createTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const statement of [
    `CREATE TABLE batches (
      batch_id     TEXT    PRIMARY KEY,
      run_id       TEXT    NOT NULL,
      phase        TEXT    NOT NULL CHECK (phase IN ('Setup', 'Teardown')),
      scripts_json TEXT    NOT NULL,
      created_at   INTEGER NOT NULL
    )`,
    'CREATE INDEX batches_by_run ON batches (run_id)',
    `CREATE TABLE script_output (
      chunk_id  INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id  TEXT    NOT NULL,
      script_id TEXT    NOT NULL,
      text      TEXT    NOT NULL
    )`,
    'CREATE INDEX script_output_by_script ON script_output (batch_id, script_id, chunk_id)'
  ]) {
    yield* sql.unsafe(statement)
  }
  yield* Effect.logInfo('Created the thread script tables')
})

/**
 * The `dia-thread-scripts` plugin's migrations, passed to `ctx.database`. `1_create_batches`
 * creates the script batches (`batches`) and their output chunks (`script_output`).
 */
export const threadScriptsMigrations: PluginMigrations = {
  '1_create_batches': createTables
}
