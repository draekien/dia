import type { PluginServices, PluginSetup } from '@dia/plugin'
import { actions, atomRegistry, followHost } from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Effect, Option, Stream } from 'effect'
import { Atom } from 'effect/reactivity'
import { FollowRunSummaries, type RunSummariesUpdate } from './calls'
import type { RunSummary } from './summaries'
import { NO_SUMMARIES, RunSummariesUiKey } from './ui'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const summaries = Atom.make<ReadonlyMap<PaneId, RunSummary>>(NO_SUMMARIES).pipe(Atom.keepAlive)
    const apply = (update: RunSummariesUpdate) =>
      update._tag === 'RunSummariesSnapshot'
        ? Effect.gen(function* () {
            atomRegistry.set(
              summaries,
              new Map(update.summaries.map((summary) => [summary.paneId, summary]))
            )
            yield* Effect.logDebug('Loaded agent summaries', { count: update.summaries.length })
            actions.resumeSelectedTab()
          })
        : Effect.sync(() =>
            atomRegistry.update(summaries, (current) =>
              new Map(current).set(update.summary.paneId, update.summary)
            )
          )
    yield* followHost(ctx, FollowRunSummaries, {}).pipe(
      Stream.runForEach((update) => (Option.isSome(update) ? apply(update.value) : Effect.void)),
      Effect.catch((error) => Effect.logError('Stopped following agent summaries', { error })),
      Effect.forkScoped
    )
    yield* ctx.provide(RunSummariesUiKey, { summaries })
    yield* Effect.logInfo('Agent summaries provided', { plugin: ctx.name })
  })

export default setup
