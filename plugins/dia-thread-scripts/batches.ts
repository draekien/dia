import {
  Array as Arr,
  Clock,
  Effect,
  Option,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import { SqlClient } from 'effect/sql'
import {
  BatchPhase,
  isUnfinished,
  type ScriptBatch,
  ScriptRun,
  type ScriptRunState,
  ScriptStopped
} from './calls'

/** The most output kept per script, in UTF-16 code units: the last 256 KiB of text. */
export const OUTPUT_LIMIT = 256 * 1024

/** A stored batch and the kept output of each of its scripts, by script id. */
export interface BatchRecord {
  readonly batch: ScriptBatch
  readonly output: Readonly<Record<string, string>>
}

/**
 * The script batches of `dia-thread-scripts` and their output, kept in the plugin's database.
 * Writes that fail are logged and leave the stored batch as it was; the batch streamed by
 * `follow` still changes.
 */
export interface BatchStore {
  /** Stores a new batch. */
  readonly create: (batch: ScriptBatch) => Effect.Effect<void>
  /** Sets script `scriptId`'s state, and its duration when given. Does nothing for an unknown id. */
  readonly setState: (
    batchId: string,
    scriptId: string,
    state: ScriptRunState,
    durationMs?: number
  ) => Effect.Effect<void>
  /** Adds `text` to script `scriptId`'s output, keeping the last {@link OUTPUT_LIMIT}. */
  readonly appendOutput: (batchId: string, scriptId: string, text: string) => Effect.Effect<void>
  /** Batch `batchId` and its output now, or none for an unknown batch. */
  readonly get: (batchId: string) => Effect.Effect<Option.Option<BatchRecord>>
  /** Batch `batchId` and its output now, then after each change; empty for an unknown batch. */
  readonly follow: (batchId: string) => Stream.Stream<BatchRecord>
  /** Deletes every batch of run `runId` and its output. */
  readonly removeRun: (runId: string) => Effect.Effect<void>
}

const Scripts = Schema.NonEmptyArray(ScriptRun)
const ScriptsJson = Schema.fromJsonString(Scripts)
const BatchRow = Schema.Struct({
  batch_id: Schema.String,
  run_id: Schema.String,
  phase: BatchPhase,
  scripts_json: ScriptsJson
})
const decodeRow = Schema.decodeUnknownOption(BatchRow)

const keepLast = (text: string) =>
  text.length > OUTPUT_LIMIT ? text.slice(text.length - OUTPUT_LIMIT) : text

const batchOfRow = (row: typeof BatchRow.Type): ScriptBatch => ({
  batchId: row.batch_id,
  runId: row.run_id,
  phase: row.phase,
  scripts: row.scripts_json
})

const withScript = (
  batch: ScriptBatch,
  scriptId: string,
  change: (run: ScriptRun) => ScriptRun
): ScriptBatch => ({
  ...batch,
  scripts: Arr.map(batch.scripts, (run) => (run.scriptId === scriptId ? change(run) : run))
})

/**
 * Opens the batch store over the plugin's `SqlClient`. Every stored script left waiting or
 * running by an earlier start is marked stopped first. Call it once per plugin entry.
 */
export const makeBatchStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const lock = yield* Semaphore.make(1)
  const live = new Map<string, SubscriptionRef.SubscriptionRef<Option.Option<BatchRecord>>>()
  const storedLength = new Map<string, number>()

  const logged =
    (operation: string, batchId: string) =>
    <A, E>(effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.tapError((cause) =>
          Effect.logError('A script batch operation failed', { operation, batchId, cause })
        )
      )

  const writeScripts = (batch: ScriptBatch) =>
    Effect.gen(function* () {
      const json = yield* Schema.encodeEffect(ScriptsJson)(batch.scripts)
      yield* sql`UPDATE batches SET scripts_json = ${json} WHERE batch_id = ${batch.batchId}`
    }).pipe(logged('writeScripts', batch.batchId), Effect.ignore)

  const load = (batchId: string) =>
    Effect.gen(function* () {
      const rows = yield* sql`SELECT * FROM batches WHERE batch_id = ${batchId}`
      const row = Option.flatMap(Option.fromUndefinedOr(rows[0]), decodeRow)
      if (Option.isNone(row)) return Option.none<BatchRecord>()
      const chunks = yield* sql<{
        readonly script_id: string
        readonly text: string
      }>`SELECT script_id, text FROM script_output WHERE batch_id = ${batchId} ORDER BY chunk_id`
      const output: Record<string, string> = {}
      for (const chunk of chunks)
        output[chunk.script_id] = keepLast((output[chunk.script_id] ?? '') + chunk.text)
      return Option.some<BatchRecord>({ batch: batchOfRow(row.value), output })
    }).pipe(
      logged('load', batchId),
      Effect.orElseSucceed(() => Option.none<BatchRecord>())
    )

  const refOf = (batchId: string) =>
    Effect.gen(function* () {
      const found = live.get(batchId)
      if (found !== undefined) return found
      const ref = yield* SubscriptionRef.make(yield* load(batchId))
      live.set(batchId, ref)
      return ref
    })

  const updateLocked = (batchId: string, change: (record: BatchRecord) => BatchRecord) =>
    Effect.gen(function* () {
      const ref = yield* refOf(batchId)
      const current = yield* SubscriptionRef.get(ref)
      if (Option.isNone(current)) {
        yield* Effect.logWarning('Ignored a change to an unknown script batch', { batchId })
        return Option.none<BatchRecord>()
      }
      const next = change(current.value)
      yield* SubscriptionRef.set(ref, Option.some(next))
      return Option.some(next)
    })

  const update = (batchId: string, change: (record: BatchRecord) => BatchRecord) =>
    lock.withPermits(1)(updateLocked(batchId, change))

  const create = (batch: ScriptBatch) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const createdAt = yield* Clock.currentTimeMillis
        const json = yield* Schema.encodeEffect(ScriptsJson)(batch.scripts).pipe(Effect.orDie)
        yield* sql`INSERT INTO batches (batch_id, run_id, phase, scripts_json, created_at)
          VALUES (${batch.batchId}, ${batch.runId}, ${batch.phase}, ${json}, ${createdAt})`.pipe(
          logged('create', batch.batchId),
          Effect.ignore
        )
        live.set(batch.batchId, yield* SubscriptionRef.make(Option.some({ batch, output: {} })))
        yield* Effect.logInfo('Stored a script batch', {
          batchId: batch.batchId,
          runId: batch.runId,
          phase: batch.phase,
          scripts: batch.scripts.length
        })
      })
    )

  const setState = (
    batchId: string,
    scriptId: string,
    state: ScriptRunState,
    durationMs?: number
  ) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const next = yield* updateLocked(batchId, (record) => ({
          ...record,
          batch: withScript(record.batch, scriptId, (run) => ({
            ...run,
            state,
            ...(durationMs === undefined ? {} : { durationMs })
          }))
        }))
        if (Option.isSome(next)) yield* writeScripts(next.value.batch)
        yield* Effect.logDebug('Set a script state', { batchId, scriptId, state: state._tag })
      })
    )

  const appendOutput = (batchId: string, scriptId: string, text: string) =>
    Effect.gen(function* () {
      const next = yield* update(batchId, (record) => ({
        ...record,
        output: { ...record.output, [scriptId]: keepLast((record.output[scriptId] ?? '') + text) }
      }))
      if (Option.isNone(next)) return
      const key = `${batchId}\u0000${scriptId}`
      const length = (storedLength.get(key) ?? 0) + text.length
      if (length <= 2 * OUTPUT_LIMIT) {
        storedLength.set(key, length)
        yield* sql`INSERT INTO script_output (batch_id, script_id, text)
          VALUES (${batchId}, ${scriptId}, ${text})`.pipe(
          logged('appendOutput', batchId),
          Effect.ignore
        )
        return
      }
      const kept = next.value.output[scriptId] ?? ''
      storedLength.set(key, kept.length)
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM script_output
              WHERE batch_id = ${batchId} AND script_id = ${scriptId}`
            yield* sql`INSERT INTO script_output (batch_id, script_id, text)
              VALUES (${batchId}, ${scriptId}, ${kept})`
          })
        )
        .pipe(logged('trimOutput', batchId), Effect.ignore)
    })

  const removeRun = (runId: string) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const rows = yield* sql<{
          readonly batch_id: string
        }>`SELECT batch_id FROM batches WHERE run_id = ${runId}`
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM script_output WHERE batch_id IN
              (SELECT batch_id FROM batches WHERE run_id = ${runId})`
            yield* sql`DELETE FROM batches WHERE run_id = ${runId}`
          })
        )
        for (const row of rows) {
          live.delete(row.batch_id)
          for (const key of storedLength.keys())
            if (key.startsWith(`${row.batch_id}\u0000`)) storedLength.delete(key)
        }
        yield* Effect.logInfo('Deleted the script batches of a run', {
          runId,
          batches: rows.length
        })
      }).pipe(logged('removeRun', runId), Effect.ignore)
    )

  const stopUnfinished = Effect.gen(function* () {
    const rows = yield* sql`SELECT * FROM batches
      WHERE scripts_json LIKE '%ScriptWaiting%' OR scripts_json LIKE '%ScriptRunning%'`
    let stopped = 0
    for (const raw of rows) {
      const row = decodeRow(raw)
      if (Option.isNone(row) || !row.value.scripts_json.some((run) => isUnfinished(run.state))) {
        continue
      }
      const batch = batchOfRow(row.value)
      yield* writeScripts({
        ...batch,
        scripts: Arr.map(batch.scripts, (run) =>
          isUnfinished(run.state) ? { ...run, state: ScriptStopped.make({}) } : run
        )
      })
      stopped += 1
    }
    yield* Effect.logInfo('Marked the scripts an earlier start left running as stopped', {
      batches: stopped
    })
  }).pipe(logged('stopUnfinished', '*'), Effect.ignore)

  yield* stopUnfinished

  const store: BatchStore = {
    create,
    setState,
    appendOutput,
    get: (batchId) => Effect.flatMap(lock.withPermits(1)(refOf(batchId)), SubscriptionRef.get),
    follow: (batchId) =>
      Stream.unwrap(Effect.map(lock.withPermits(1)(refOf(batchId)), SubscriptionRef.changes)).pipe(
        Stream.filter(Option.isSome),
        Stream.map((record) => record.value)
      ),
    removeRun
  }
  return store
})
