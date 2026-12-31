import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { RunSummariesKey } from '@dia-plugin/dia-run-events/summaries'
import { Effect, Queue, Stream } from 'effect'
import {
  attentionChanged,
  INITIAL_RULE_STATE,
  type RuleStep,
  summariesChanged,
  summariesFound,
  workspaceChanged
} from './notification-rule'

const followSummaries = (ctx: HostPluginContext, steps: Queue.Queue<RuleStep>) =>
  ctx.whenProvided([RunSummariesKey], ({ runSummaries }) =>
    runSummaries.changes.pipe(
      Stream.mapAccum(
        () => false,
        (found, summaries) => [
          true,
          [found ? summariesChanged(summaries) : summariesFound(summaries)]
        ]
      ),
      Stream.runForEach((step) => Queue.offer(steps, step)),
      Effect.forkScoped
    )
  )

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const summarySteps = yield* Queue.unbounded<RuleStep>()
    yield* followSummaries(ctx, summarySteps)
    yield* Stream.mergeAll(
      [
        Stream.map(ctx.workspace, workspaceChanged),
        Stream.map(ctx.window.attended, attentionChanged),
        Stream.fromQueue(summarySteps)
      ],
      { concurrency: 'unbounded' }
    ).pipe(
      Stream.mapAccum(
        () => INITIAL_RULE_STATE,
        (state, step) => step(state)
      ),
      Stream.runForEach((notification) =>
        Effect.logInfo('Notifying about an agent', { paneId: notification.paneId }).pipe(
          Effect.andThen(ctx.window.notify(notification))
        )
      ),
      Effect.forkScoped
    )
    yield* Effect.logInfo('Watching agents for notifications', { plugin: ctx.name })
  })

export default setup
