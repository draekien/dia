import type { PluginMigrations } from '@dia/plugin'
import { Effect } from 'effect'
import { SqlClient } from 'effect/sql'

const createTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const statement of [
    `CREATE TABLE run_events (
      sequence     INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id       TEXT    NOT NULL,
      event_type   TEXT    NOT NULL,
      item_id      TEXT,
      source_uuid  TEXT,
      occurred_at  INTEGER NOT NULL,
      payload_json TEXT    NOT NULL
    )`,
    `CREATE UNIQUE INDEX run_events_source
      ON run_events (run_id, source_uuid, COALESCE(item_id, '')) WHERE source_uuid IS NOT NULL`,
    'CREATE INDEX run_events_by_run ON run_events (run_id, sequence)',
    `CREATE TABLE run_items (
      run_id       TEXT    NOT NULL,
      item_id      TEXT    NOT NULL,
      position     INTEGER NOT NULL,
      kind         TEXT    NOT NULL CHECK (kind IN ('message', 'reasoning', 'tool_call')),
      streaming    INTEGER NOT NULL CHECK (streaming IN (0, 1)),
      payload_json TEXT    NOT NULL,
      PRIMARY KEY (run_id, item_id)
    )`,
    'CREATE UNIQUE INDEX run_items_by_position ON run_items (run_id, position)',
    `CREATE TABLE transcript_cursors (
      session_id TEXT    PRIMARY KEY,
      last_uuid  TEXT    NOT NULL,
      file_size  INTEGER NOT NULL,
      mtime_ms   INTEGER NOT NULL
    )`,
    `CREATE TABLE handover (
      id        INTEGER PRIMARY KEY CHECK (id = 1),
      copied_at INTEGER NOT NULL
    )`
  ]) {
    yield* sql.unsafe(statement)
  }
  yield* Effect.logInfo('Created the run event tables')
})

const indexEventTypes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe('CREATE INDEX run_events_by_type ON run_events (run_id, event_type, sequence)')
  yield* Effect.logInfo('Indexed run events by type')
})

const allowPluginItems = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const statement of [
    `CREATE TABLE run_items_next (
      run_id       TEXT    NOT NULL,
      item_id      TEXT    NOT NULL,
      position     INTEGER NOT NULL,
      kind         TEXT    NOT NULL CHECK (kind IN ('message', 'reasoning', 'tool_call', 'plugin')),
      streaming    INTEGER NOT NULL CHECK (streaming IN (0, 1)),
      payload_json TEXT    NOT NULL,
      PRIMARY KEY (run_id, item_id)
    )`,
    `INSERT INTO run_items_next (run_id, item_id, position, kind, streaming, payload_json)
      SELECT run_id, item_id, position, kind, streaming, payload_json FROM run_items`,
    'DROP TABLE run_items',
    'ALTER TABLE run_items_next RENAME TO run_items',
    'CREATE UNIQUE INDEX run_items_by_position ON run_items (run_id, position)'
  ]) {
    yield* sql.unsafe(statement)
  }
  yield* Effect.logInfo('Allowed plugin items in the run item projection')
})

const createActivityLines = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const statement of [
    `CREATE TABLE activity_lines (
      pane_id       TEXT PRIMARY KEY,
      activity_json TEXT NOT NULL
    )`,
    `CREATE TABLE activity_handover (
      id        INTEGER PRIMARY KEY CHECK (id = 1),
      copied_at INTEGER NOT NULL
    )`
  ]) {
    yield* sql.unsafe(statement)
  }
  yield* Effect.logInfo('Created the activity line tables')
})

/**
 * The `dia-run-events` plugin's migrations, passed to `ctx.database`. `1_create_run_events` creates
 * the run event log (`run_events`), its item projection (`run_items`), the transcript cursors and
 * the `handover` row that records the one-time copy from `host.db`. No trigger deletes an event.
 * `2_index_run_events_by_type` indexes a run's events by type. `3_run_items_plugin_kind` lets
 * `run_items` hold plugin items. `4_create_activity_lines` creates each pane's activity line
 * (`activity_lines`) and the `activity_handover` row that records the one-time copy from
 * `activity.json`.
 */
export const runEventsMigrations: PluginMigrations = {
  '1_create_run_events': createTables,
  '2_index_run_events_by_type': indexEventTypes,
  '3_run_items_plugin_kind': allowPluginItems,
  '4_create_activity_lines': createActivityLines
}
