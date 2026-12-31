import {
  type HostPluginContext,
  hostDatabaseOf,
  hostSettingsOf,
  type PluginSetup
} from '@dia/plugin'
import {
  type RunEvents,
  RunEventsKey,
  RunEventWriteError
} from '@dia-plugin/dia-run-events/run-events'
import { type Runs, RunsKey } from '@dia-plugin/dia-runs/runs'
import { WorktreesKey } from '@dia-plugin/dia-worktrees/worktrees'
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Context, Effect, Layer, Option, Ref, SubscriptionRef } from 'effect'
import { SqlClient } from 'effect/sql'
import { handOverFromHostDatabase } from './handover'
import { workspaceMigrations } from './migrations'
import { type OnEvent, PaneWorkspace, PaneWorkspaceLive } from './pane-workspace'
import { PathOwner, RunLog, SaveStatusFeed, SaveStatusFeedLive, Worktrees } from './ports'
import { openProjectsFolder, serveProjectsFolder } from './projects-folder'
import { makeProvidedWorktrees } from './provided-worktrees'
import { ProvidedRuns, RunsClientLive } from './runs-client'
import { serveWorkspaceCalls } from './serve-calls'
import { WorkspaceKey } from './service'
import { makeWorkspaceProblemsLive, WorkspaceProblems } from './workspace-problems'
import { makeWorkspaceStoreLive } from './workspace-store'

const userDataOf = (dataDir: string): string => `${dataDir}/../..`

const followRuns = Effect.fnUntraced(function* (ctx: HostPluginContext) {
  const runs = yield* SubscriptionRef.make(Option.none<Runs>())
  yield* ctx.whenProvided([RunsKey], ({ runs: provided }) =>
    Effect.acquireRelease(SubscriptionRef.set(runs, Option.some(provided)), () =>
      SubscriptionRef.set(runs, Option.none())
    )
  )
  return runs
})

const followRunEvents = Effect.fnUntraced(function* (ctx: HostPluginContext) {
  const current = yield* Ref.make(Option.none<RunEvents>())
  yield* ctx.whenProvided([RunEventsKey], ({ runEvents: provided }) =>
    Effect.acquireRelease(Ref.set(current, Option.some(provided)), () =>
      Ref.set(current, Option.none())
    )
  )
  return RunLog.of({
    append: (runId, entries) =>
      Effect.flatMap(
        Ref.get(current),
        Option.match({
          onNone: () =>
            Effect.fail(new RunEventWriteError({ cause: 'No run event log is provided' })),
          onSome: (log) => log.append(runId, entries)
        })
      )
  })
})

const followWorktrees = Effect.fnUntraced(function* (ctx: HostPluginContext) {
  const worktrees = yield* makeProvidedWorktrees
  yield* ctx.whenProvided([WorktreesKey], worktrees.provide)
  return Worktrees.of({ use: worktrees.use })
})

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const sql = yield* ctx.database(workspaceMigrations)
    yield* handOverFromHostDatabase(hostDatabaseOf(ctx.dataDir)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provide(NodeFileSystem.layer)
    )
    const runs = yield* followRuns(ctx)
    const runLog = yield* followRunEvents(ctx)
    const worktrees = yield* followWorktrees(ctx)
    const userData = userDataOf(ctx.dataDir)
    const projectsFolder = yield* openProjectsFolder(hostSettingsOf(ctx.dataDir)).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provide(NodeFileSystem.layer)
    )
    const context = yield* Layer.build(
      makeWorkspaceProblemsLive(userData).pipe(
        Layer.provideMerge(PaneWorkspaceLive),
        Layer.provideMerge(Layer.mergeAll(RunsClientLive, makeWorkspaceStoreLive(userData))),
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(SqlClient.SqlClient, sql),
            Layer.succeed(ProvidedRuns, runs),
            Layer.succeed(RunLog, runLog),
            Layer.succeed(Worktrees, worktrees),
            Layer.succeed(PathOwner, { subscribe: ctx.onPathsMoved }),
            SaveStatusFeedLive,
            NodeServices.layer
          )
        )
      )
    )
    const workspace = Context.get(context, PaneWorkspace)

    const onEvent: OnEvent = (event) =>
      runLog.append(event.paneId, [{ event }]).pipe(
        Effect.retry({ times: 3 }),
        Effect.catch((cause) =>
          Effect.logError('Could not record the attention change of a tab', {
            paneId: event.paneId,
            cause
          })
        ),
        Effect.asVoid
      )

    yield* ctx.provide(WorkspaceKey, {
      changes: workspace.changes,
      renameTab: workspace.renameTab,
      selectTab: (paneId) =>
        workspace
          .selectTab(paneId, onEvent)
          .pipe(
            Effect.catchTag('TabNotFoundError', (error) =>
              Effect.logWarning('Found no tab to select', { paneId: error.paneId })
            )
          )
    })
    yield* serveWorkspaceCalls(ctx, {
      workspace,
      problems: Context.get(context, WorkspaceProblems),
      saveStatus: Context.get(context, SaveStatusFeed),
      onEvent
    })
    yield* serveProjectsFolder(ctx, projectsFolder)
    yield* Effect.logInfo('Workspace provided', { plugin: ctx.name })
  })

export default setup
