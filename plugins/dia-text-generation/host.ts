import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { RunEventsKey } from '@dia-plugin/dia-run-events/run-events'
import { WorkspaceKey, type WorkspaceService } from '@dia-plugin/dia-workspace/service'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Deferred, Effect, Option, Stream, SubscriptionRef } from 'effect'
import { startAutoTitle } from './auto-title'
import { FollowTextGenerationSettings, RegenerateTitle, SetTextGenerationSettings } from './calls'
import { regenerateTitle } from './regenerate'
import { makeTitleSettings } from './settings'
import { makeTitleWriter } from './writer'

const followWorkspace = ({ changes }: WorkspaceService) =>
  Effect.gen(function* () {
    const first = yield* Deferred.make<SubscriptionRef.SubscriptionRef<Workspace>>()
    yield* changes.pipe(
      Stream.runForEach((workspace) =>
        Deferred.isDone(first).pipe(
          Effect.flatMap((ready) =>
            ready
              ? Effect.flatMap(Deferred.await(first), (ref) => SubscriptionRef.set(ref, workspace))
              : Effect.flatMap(SubscriptionRef.make(workspace), (ref) =>
                  Deferred.succeed(first, ref)
                )
          )
        )
      ),
      Effect.forkScoped
    )
    return yield* Deferred.await(first)
  })

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const settings = yield* makeTitleSettings(ctx.dataDir)

    yield* ctx.serve(FollowTextGenerationSettings, () => settings.follow)
    yield* ctx.serve(SetTextGenerationSettings, ({ settings: next }) => settings.set(next))

    yield* ctx.whenProvided(
      [AgentAdaptersKey, RunEventsKey, WorkspaceKey],
      ({ agentAdapters, runEvents, workspace }) =>
        Effect.gen(function* () {
          const writer = makeTitleWriter({
            settings: settings.current,
            adapters: Stream.runHead(agentAdapters.adapters).pipe(
              Effect.map(Option.getOrElse(() => []))
            )
          })
          const deps = { snapshot: runEvents.snapshot, writer, rename: workspace.renameTab }
          const latest = yield* followWorkspace(workspace)
          yield* startAutoTitle({
            ...deps,
            events: runEvents.subscribe,
            workspace: SubscriptionRef.get(latest)
          })
          yield* ctx.serve(RegenerateTitle, ({ paneId }) => regenerateTitle(deps, paneId))
        })
    )
    yield* Effect.logInfo('Text generation set up', { plugin: ctx.name })
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
