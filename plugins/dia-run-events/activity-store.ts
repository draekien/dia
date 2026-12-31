import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Clock, Context, Data, Effect, FileSystem, Layer, Option, Result, Schema } from 'effect'
import { SqlClient } from 'effect/sql'
import { Activity } from './summaries'

/** Failure raised when the stored activity lines cannot be written. Carries the underlying cause. */
export class ActivityWriteError extends Data.TaggedError('ActivityWriteError')<{
  readonly cause: unknown
}> {}

/**
 * Each pane's last activity line, kept in the plugin's database. Provide it with
 * {@link ActivityStoreLive}.
 */
export class ActivityStore extends Context.Service<
  ActivityStore,
  {
    /** Every stored line by pane id; a row that cannot be read is left out, and a failed read is empty (both logged). */
    readonly load: Effect.Effect<ReadonlyMap<PaneId, Activity>>
    /**
     * In one transaction, stores each line of `lines` and deletes the lines of `removed`. Lines of
     * other panes stay. Fails with {@link ActivityWriteError}, and then nothing changes.
     */
    readonly save: (
      lines: ReadonlyMap<PaneId, Activity>,
      removed: ReadonlySet<PaneId>
    ) => Effect.Effect<void, ActivityWriteError>
  }
>()('ActivityStore') {}

const ActivityJson = Schema.fromJsonString(Activity)
const decodeActivity = Schema.decodeUnknownResult(ActivityJson)
const encodeActivity = Schema.encodeSync(ActivityJson)

const decodeActivityFile = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Record(Schema.String, Activity))
)

const upsert = (paneId: PaneId, activity: Activity) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const row = { pane_id: paneId, activity_json: encodeActivity(activity) }
    yield* sql`INSERT INTO activity_lines ${sql.insert(row)}
      ON CONFLICT (pane_id) DO UPDATE SET activity_json = excluded.activity_json`
  })

/** Live {@link ActivityStore}. Requires `SqlClient` with `runEventsMigrations` applied. */
export const ActivityStoreLive = Layer.effect(
  ActivityStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const load = Effect.gen(function* () {
      const rows = yield* sql<{ readonly pane_id: string; readonly activity_json: string }>`
        SELECT pane_id, activity_json FROM activity_lines`
      const lines = new Map<PaneId, Activity>()
      for (const row of rows) {
        const decoded = decodeActivity(row.activity_json)
        if (Result.isFailure(decoded)) {
          yield* Effect.logWarning('Stored activity line is malformed; ignoring it', {
            paneId: row.pane_id
          })
        } else {
          lines.set(row.pane_id, decoded.success)
        }
      }
      return lines as ReadonlyMap<PaneId, Activity>
    }).pipe(
      Effect.catch((cause) =>
        Effect.logError('Could not read the stored activity lines', { cause }).pipe(
          Effect.as(new Map<PaneId, Activity>())
        )
      ),
      Effect.withSpan('ActivityStore.load')
    )

    const save = Effect.fn('ActivityStore.save')(function* (
      lines: ReadonlyMap<PaneId, Activity>,
      removed: ReadonlySet<PaneId>
    ) {
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            for (const [paneId, activity] of lines) yield* upsert(paneId, activity)
            for (const paneId of removed) {
              yield* sql`DELETE FROM activity_lines WHERE pane_id = ${paneId}`
            }
          })
        )
        .pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError((cause) => new ActivityWriteError({ cause }))
        )
      yield* Effect.logDebug('Persisted activity', { stored: lines.size, removed: removed.size })
    })

    return ActivityStore.of({ load, save })
  })
)

const readActivityFile = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    if (!(yield* fs.exists(path))) {
      yield* Effect.logInfo('No activity file to copy the activity lines from', { path })
      return Option.some<Readonly<Record<string, Activity>>>({})
    }
    const decoded = decodeActivityFile(yield* fs.readFileString(path))
    if (Result.isFailure(decoded)) {
      yield* Effect.logWarning('Activity file is malformed; ignoring it', { path })
      return Option.some<Readonly<Record<string, Activity>>>({})
    }
    return Option.some(decoded.success)
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning('Failed to read the activity file; a later start reads it again', {
        path,
        cause
      }).pipe(Effect.as(Option.none<Readonly<Record<string, Activity>>>()))
    )
  )

/**
 * Copies the activity lines of the `activity.json` at `activityPath` into the plugin's database,
 * once: it does nothing when the `activity_handover` row exists, and it writes that row in the same
 * transaction as the copy. The file is only read. A missing or malformed file copies nothing and
 * still counts as done; a file that cannot be read is tried again at the next call. Call it after
 * the plugin's migrations and before anything stores a line.
 */
export const handOverActivity = Effect.fn('RunEvents.handOverActivity')(function* (
  activityPath: string
) {
  const sql = yield* SqlClient.SqlClient
  const done = yield* sql<{ readonly id: number }>`SELECT id FROM activity_handover`
  if (done.length > 0) {
    yield* Effect.logDebug('The activity lines were already copied from activity.json')
    return
  }
  const lines = yield* readActivityFile(activityPath)
  if (Option.isNone(lines)) return
  const copied = Object.entries(lines.value)
  const copiedAt = yield* Clock.currentTimeMillis
  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const [paneId, activity] of copied) yield* upsert(paneId, activity)
      yield* sql`INSERT INTO activity_handover ${sql.insert({ id: 1, copied_at: copiedAt })}`
    })
  )
  yield* Effect.logInfo('Copied the activity lines from activity.json', {
    activityPath,
    lines: copied.length
  })
})
