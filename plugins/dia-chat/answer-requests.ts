import { callHostWhenServed } from '@dia/renderer-plugin'
import { ResolvePermission, ResolvePlanReview, ResolveQuestion } from '@dia-plugin/dia-runs/calls'
import { Effect } from 'effect'
import type { Rpc } from 'effect/rpc'

const answer = <R extends Rpc.AnyWithProps>(rpc: R, payload: Rpc.PayloadConstructor<R>): void => {
  Effect.runFork(
    callHostWhenServed('dia-runs', rpc, payload).pipe(
      Effect.catchCause((cause) => Effect.logWarning(`Command ${rpc._tag} failed`, cause))
    )
  )
}

/** Answers permission request `requestId` of run `runId`. A failure is logged and not reported. */
export const resolvePermission = (
  runId: string,
  requestId: string,
  response: typeof ResolvePermission.payloadSchema.Type.response
): void => answer(ResolvePermission, { runId, requestId, response })

/** Answers clarifying question `requestId` of run `runId`. A failure is logged and not reported. */
export const resolveQuestion = (
  runId: string,
  requestId: string,
  response: typeof ResolveQuestion.payloadSchema.Type.response
): void => answer(ResolveQuestion, { runId, requestId, response })

/** Approves or rejects plan review `requestId` of run `runId`. A failure is logged and not reported. */
export const resolvePlanReview = (runId: string, requestId: string, approved: boolean): void =>
  answer(ResolvePlanReview, { runId, requestId, approved })
