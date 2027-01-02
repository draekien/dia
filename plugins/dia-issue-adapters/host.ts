import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import type { ProjectId } from '@dia-plugin/dia-workspace/project'
import { WorkspaceKey } from '@dia-plugin/dia-workspace/service'
import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { Effect, Stream, SubscriptionRef } from 'effect'
import { FollowProjectIssues, GetProjectIssue, RefreshProjectIssues } from './calls'
import { IssueUnavailable } from './issue'
import { makeIssueRegistry } from './issue-registry'
import { IssueAdaptersKey } from './registry'

const directoryOf = (workspace: Workspace | null, projectId: ProjectId): string | null =>
  workspace?.projects.find((entry) => entry.project.projectId === projectId)?.project.directory ??
  null

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const registry = yield* makeIssueRegistry()
    yield* ctx.provide(IssueAdaptersKey, registry)

    const workspace = yield* SubscriptionRef.make<Workspace | null>(null)
    yield* ctx.whenProvided([WorkspaceKey], ({ workspace: service }) =>
      service.changes.pipe(
        Stream.runForEach((next) => SubscriptionRef.set(workspace, next)),
        Effect.forkScoped
      )
    )

    const directory = (projectId: ProjectId) =>
      Effect.map(SubscriptionRef.get(workspace), (current) => directoryOf(current, projectId))

    yield* ctx.serve(FollowProjectIssues, ({ projectId }) =>
      SubscriptionRef.changes(workspace).pipe(
        Stream.map((current) => directoryOf(current, projectId)),
        Stream.changes,
        Stream.switchMap((dir) => (dir === null ? Stream.make([]) : registry.follow(dir)))
      )
    )
    yield* ctx.serve(RefreshProjectIssues, ({ projectId }) =>
      Effect.flatMap(directory(projectId), (dir) =>
        dir === null ? Effect.void : registry.refresh(dir)
      )
    )
    yield* ctx.serve(GetProjectIssue, ({ projectId, adapter, id }) =>
      Effect.flatMap(directory(projectId), (dir) =>
        dir === null
          ? Effect.succeed(IssueUnavailable.make({ message: 'project not found' }))
          : registry.get(dir, adapter, id)
      )
    )
    yield* Effect.logInfo('Issue adapter registry provided', { plugin: ctx.name })
  })

/** Provides {@link IssueAdaptersKey} and serves the project issue RPCs. Loaded by dia as the host entry of `dia-issue-adapters`. */
export default setup
