import type { PathsMoved } from '@shared/plugin/paths-moved'
import { Effect, Layer } from 'effect'
import { PathMoves } from './path-moves'

const PLUGIN = 'host'
const MIGRATION = '1_profile_location'

/**
 * Records `move`, the move of an earlier profile folder that main sent in `HostInit`, with
 * {@link PathMoves} as the Host's data migration `1_profile_location`, once. Does nothing when
 * `move` is null or the migration has run. A `PathMovesError` is a defect, so the Host does not
 * start: a plugin data migration recorded before this move would leave paths under the earlier
 * folder that no later move rewrites. Run it before any plugin data migration.
 */
export const recordProfileMove = Effect.fn('recordProfileMove')(function* (
  move: PathsMoved | null
) {
  if (move === null) return
  const moves = yield* PathMoves
  if (yield* moves.hasRun(PLUGIN, MIGRATION)) {
    yield* Effect.logDebug('Profile move already recorded', move)
    return
  }
  yield* moves.recordMove(PLUGIN, MIGRATION, move)
  yield* Effect.logInfo('Recorded the move of the earlier profile folder', move)
}, Effect.orDie)

/** A layer that runs {@link recordProfileMove} for `move` when it is built. Requires {@link PathMoves}. */
export const recordProfileMoveLive = (move: PathsMoved | null) =>
  Layer.effectDiscard(recordProfileMove(move))
