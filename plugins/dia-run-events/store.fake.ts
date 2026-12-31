import { Layer } from 'effect'
import { SqlClient } from 'effect/sql'
import { openDatabase } from '../../src/host/services/database'
import { runEventsMigrations } from './migrations'
import { type RunEventStore, RunEventStoreLive } from './store'

/**
 * The `dia-run-events` store and the `SqlClient` it writes, over an in-memory database that is
 * discarded with the layer. Each build starts with no stored events. For tests.
 */
export const RunEventStoreTestLayer: Layer.Layer<RunEventStore | SqlClient.SqlClient> =
  Layer.provideMerge(
    RunEventStoreLive,
    Layer.effect(SqlClient.SqlClient, openDatabase(':memory:', runEventsMigrations))
  ).pipe(Layer.orDie)
