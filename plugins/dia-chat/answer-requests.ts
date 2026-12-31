import { ResolvePermission, ResolvePlanReview, ResolveQuestion } from '@dia-plugin/dia-runs/calls'
import { runCommand } from './run-command'

/** Answers permission request `requestId` of run `runId`. A failure is logged and not reported. */
export const resolvePermission = (
  runId: string,
  requestId: string,
  response: typeof ResolvePermission.payloadSchema.Type.response
): void => runCommand(ResolvePermission, { runId, requestId, response })

/** Answers clarifying question `requestId` of run `runId`. A failure is logged and not reported. */
export const resolveQuestion = (
  runId: string,
  requestId: string,
  response: typeof ResolveQuestion.payloadSchema.Type.response
): void => runCommand(ResolveQuestion, { runId, requestId, response })

/** Approves or rejects plan review `requestId` of run `runId`. A failure is logged and not reported. */
export const resolvePlanReview = (runId: string, requestId: string, approved: boolean): void =>
  runCommand(ResolvePlanReview, { runId, requestId, approved })
