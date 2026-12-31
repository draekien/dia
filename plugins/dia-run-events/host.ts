import { type HostPluginContext, hostDatabaseOf, type PluginSetup } from '@dia/plugin'
import type { AgentBackend } from '@dia-plugin/dia-agent-adapters/backend'
import { ModelsLoading } from '@dia-plugin/dia-agent-adapters/models'
import { type AgentAdapters, AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import type { PaneId, Workspace } from '@dia-plugin/dia-workspace/workspace'
import * as NodeCrypto from '@effect/platform-node/NodeCrypto'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import {
  Context,
  Deferred,
  Effect,
  Equal,
  Layer,
  Option,
  Ref,
  Stream,
  SubscriptionRef
} from 'effect'
import { SqlClient } from 'effect/sql'
import { ActivityStoreLive, handOverActivity } from './activity-store'
import {
  FollowRunChat,
  FollowRunSummaries,
  RunChatSnapshot,
  RunEventCommitted,
  RunSummariesSnapshot,
  type RunSummariesUpdate,
  RunSummaryChanged
} from './calls'
import { handOverFromHostDatabase } from './handover'
import { runEventsMigrations } from './migrations'
import {
  RunChatProjection,
  RunChatProjectionLive,
  RunModelCatalog,
  RunWorkspace
} from './projection'
import { RunEventRecorder, RunEventRecorderLive, Transcripts } from './recorder'
import { type RunEvents, RunEventsKey } from './run-events'
import { RunSummariesLive, RunSummariesProjection } from './run-summaries'
import { RunEventStore, RunEventStoreLive } from './store'
import { type RunSummaries, RunSummariesKey, type RunSummary } from './summaries'

const activityFileOf = (dataDir: string): string => `${dataDir}/../../activity.json`

const followWorkspace = (ctx: HostPluginContext) =>
  Effect.gen(function* () {
    const latest = yield* SubscriptionRef.make(Option.none<Workspace>())
    yield* ctx.whenProvided([WorkspaceKey], ({ workspace }) =>
      Effect.gen(function* () {
        const filled = yield* Deferred.make<void>()
        yield* workspace.changes.pipe(
          Stream.runForEach((next) =>
            SubscriptionRef.set(latest, Option.some(next)).pipe(
              Effect.andThen(Deferred.succeed(filled, undefined))
            )
          ),
          Effect.ensuring(Deferred.succeed(filled, undefined)),
          Effect.forkScoped
        )
        yield* Deferred.await(filled)
      })
    )
    return latest
  })

const followBackend = (ctx: HostPluginContext) =>
  Effect.gen(function* () {
    const adapters = yield* Ref.make(Option.none<AgentAdapters>())
    const runs = yield* Ref.make(Option.none<Runs>())
    yield* ctx.whenProvided([AgentAdaptersKey], ({ agentAdapters }) =>
      Effect.acquireRelease(Ref.set(adapters, Option.some(agentAdapters)), () =>
        Ref.set(adapters, Option.none()).pipe(
          Effect.andThen(
            Effect.logInfo('The adapter registry was withdrawn; reads find no adapter')
          )
        )
      )
    )
    yield* ctx.whenProvided([RunsKey], ({ runs: provided }) =>
      Effect.acquireRelease(Ref.set(runs, Option.some(provided)), () =>
        Ref.set(runs, Option.none())
      )
    )
    const backendIds = yield* Ref.make(new Map<string, string>())
    const backendIdOf = (runId: string, loadedRuns: Runs) =>
      Effect.gen(function* () {
        const known = (yield* Ref.get(backendIds)).get(runId)
        if (known !== undefined) return known
        const info = (yield* loadedRuns.list).find((candidate) => candidate.runId === runId)
        if (info === undefined) return undefined
        yield* Ref.update(backendIds, (ids) => new Map(ids).set(runId, info.backend))
        return info.backend
      })
    const adapterOf = (runId: string) =>
      Effect.gen(function* () {
        const loadedRuns = yield* Ref.get(runs)
        const loadedAdapters = yield* Ref.get(adapters)
        if (Option.isNone(loadedRuns) || Option.isNone(loadedAdapters)) return undefined
        const id = yield* backendIdOf(runId, loadedRuns.value)
        return id === undefined ? undefined : { id, registry: loadedAdapters.value }
      })
    const withBackend = <A>(
      runId: string,
      read: (loaded: AgentBackend) => Effect.Effect<Option.Option<A>>
    ) =>
      Effect.gen(function* () {
        const adapter = yield* adapterOf(runId)
        const loaded = adapter === undefined ? undefined : yield* adapter.registry.get(adapter.id)
        if (loaded === undefined || Option.isNone(loaded)) {
          return yield* Effect.logWarning('No agent adapter to read a transcript with', {
            runId,
            adapter: adapter?.id
          }).pipe(Effect.as(Option.none<A>()))
        }
        return yield* read(loaded.value.backend)
      })
    const transcripts = Transcripts.of({
      transcriptInfo: (runId, sessionId, cwd) =>
        withBackend(runId, (loaded) => loaded.transcriptInfo(sessionId, cwd)),
      readTranscriptAfter: (runId, sessionId, cwd, afterUuid) =>
        withBackend(runId, (loaded) => loaded.readTranscriptAfter(sessionId, cwd, afterUuid))
    })
    const current = (runId: string) =>
      Effect.gen(function* () {
        const adapter = yield* adapterOf(runId)
        if (adapter === undefined) return ModelsLoading.make({})
        return yield* adapter.registry
          .models(adapter.id)
          .pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow))
      })
    return { transcripts, catalog: RunModelCatalog.of({ current }) }
  })

const followRunChat = (
  store: RunEventStore['Service'],
  projection: RunChatProjection['Service'],
  runId: string
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const later = yield* store.subscribe
      const snapshot = yield* projection.snapshot(runId)
      yield* Effect.logDebug('Following a run chat', { runId, seq: snapshot.seq })
      const events = later.pipe(
        Stream.filter(
          (committed) => committed.runId === runId && committed.sequence > snapshot.seq
        ),
        Stream.map((committed) =>
          RunEventCommitted.make({ sequence: committed.sequence, event: committed.event })
        )
      )
      return Stream.concat(Stream.make(RunChatSnapshot.make({ snapshot })), events)
    })
  )

const updatesSince = (
  previous: Option.Option<ReadonlyMap<PaneId, RunSummary>>,
  next: ReadonlyMap<PaneId, RunSummary>
): ReadonlyArray<RunSummariesUpdate> =>
  Option.match(previous, {
    onNone: () => [RunSummariesSnapshot.make({ summaries: [...next.values()] })],
    onSome: (seen) =>
      [...next.values()]
        .filter((summary) => !Equal.equals(seen.get(summary.paneId), summary))
        .map((summary) => RunSummaryChanged.make({ summary }))
  })

const followRunSummaries = (summaries: RunSummaries) =>
  summaries.changes.pipe(
    Stream.mapAccum(
      () => Option.none<ReadonlyMap<PaneId, RunSummary>>(),
      (previous, next) => [Option.some(next), updatesSince(previous, next)] as const
    )
  )

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const sql = yield* ctx.database(runEventsMigrations)
    yield* handOverFromHostDatabase(hostDatabaseOf(ctx.dataDir)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provide(NodeFileSystem.layer)
    )
    yield* handOverActivity(activityFileOf(ctx.dataDir)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provide(NodeFileSystem.layer)
    )
    const workspace = yield* followWorkspace(ctx)
    const { transcripts, catalog } = yield* followBackend(ctx)
    const context = yield* Layer.build(
      Layer.mergeAll(RunChatProjectionLive, RunSummariesLive).pipe(
        Layer.provide(ActivityStoreLive),
        Layer.provideMerge(RunEventRecorderLive),
        Layer.provideMerge(RunEventStoreLive),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(SqlClient.SqlClient, sql),
            Layer.succeed(Transcripts, transcripts),
            Layer.succeed(RunModelCatalog, catalog),
            Layer.succeed(RunWorkspace, workspace),
            NodeCrypto.layer
          )
        )
      )
    )
    const store = Context.get(context, RunEventStore)
    const recorder = Context.get(context, RunEventRecorder)
    const projection = Context.get(context, RunChatProjection)
    const startSequence = yield* store.highestSequence
    const runEvents: RunEvents = {
      append: store.append,
      committed: store.committed,
      subscribe: store.subscribe,
      readTagged: store.readTagged,
      highestSequence: store.highestSequence,
      startSequence,
      record: recorder.open,
      snapshot: projection.snapshot,
      seed: projection.seed,
      release: projection.release
    }
    yield* ctx.provide(RunEventsKey, runEvents)
    const summaries = Context.get(context, RunSummariesProjection)
    yield* ctx.provide(RunSummariesKey, summaries)
    yield* ctx.serve(FollowRunSummaries, () => followRunSummaries(summaries))
    yield* ctx.serve(FollowRunChat, ({ runId }) => followRunChat(store, projection, runId))
    yield* Effect.logInfo('Run event log provided', { plugin: ctx.name, startSequence })
  })

export default setup
