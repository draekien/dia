import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { RunSummariesKey } from '@dia-plugin/dia-run-events/summaries'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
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

const followWorkspace = (ctx: HostPluginContext, steps: Queue.Queue<RuleStep>) =>
  ctx.whenProvided([WorkspaceKey], ({ workspace }) =>
    Effect.gen(function* () {
      yield* workspace.changes.pipe(
        Stream.runForEach((next) => Queue.offer(steps, workspaceChanged(next))),
        Effect.forkScoped
      )
      yield* ctx.window.notificationClicked.pipe(
        Stream.runForEach((paneId) =>
          Effect.logInfo('Showing the tab of a clicked notification', { paneId }).pipe(
            Effect.andThen(workspace.selectTab(paneId))
          )
        ),
        Effect.forkScoped({ startImmediately: true })
      )
    })
  )

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const serviceSteps = yield* Queue.unbounded<RuleStep>()
    yield* followWorkspace(ctx, serviceSteps)
    yield* followSummaries(ctx, serviceSteps)
    yield* Stream.mergeAll(
      [Stream.map(ctx.window.attended, attentionChanged), Stream.fromQueue(serviceSteps)],
      { concurrency: 'unbounded' }
    ).pipe(
      Stream.mapAccum(
        () => INITIAL_RULE_STATE,
        (state, step) => step(state)
      ),
      Stream.runForEach((notification) =>
        Effect.logInfo('Notifying about an agent', { paneId: notification.id }).pipe(
          Effect.andThen(ctx.window.notify(notification))
        )
      ),
      Effect.forkScoped
    )
    yield* Effect.logInfo('Watching agents for notifications', { plugin: ctx.name })
  })

export default setup
