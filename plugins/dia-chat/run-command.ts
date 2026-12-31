import { callHostWhenServed } from '@dia/renderer-plugin'
import { Effect } from 'effect'
import type { Rpc } from 'effect/rpc'

/**
 * Sends the `dia-runs` command `rpc` without waiting for it, sending it again for a while when
 * `dia-runs` is not serving. A failure is logged and not reported.
 */
export const runCommand = <R extends Rpc.AnyWithProps>(
  rpc: R,
  payload: Rpc.PayloadConstructor<R>
): void => {
  Effect.runFork(
    callHostWhenServed('dia-runs', rpc, payload).pipe(
      Effect.catchCause((cause) => Effect.logWarning(`Command ${rpc._tag} failed`, cause))
    )
  )
}
