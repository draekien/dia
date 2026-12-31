import type { HostPluginContext, PluginCallAttempt } from '@dia/plugin'
import { Effect, Equal, Fiber, Option, Predicate, Stream, SubscriptionRef } from 'effect'
import {
  ArchiveTab,
  CreateTab,
  CreateTabFailed,
  DeleteTab,
  DeleteUnreadableRow,
  FollowSaveStatus,
  FollowWorkspace,
  FollowWorkspaceProblems,
  GetWorkspace,
  ImportSessions,
  ListImportableSessions,
  ListWorkspaceProblems,
  MoveProject,
  RegisterProject,
  RemoveProject,
  RenameTab,
  ResolveImportConflict,
  SelectTab,
  SetModel,
  SetPermissionMode,
  SetThinkingLevel,
  UnarchiveTab,
  WorkspaceSnapshot,
  WorkspaceUpdated
} from './calls'
import type { OnEvent, PaneWorkspace } from './pane-workspace'
import type { SaveStatusFeed } from './ports'
import type { TabNotFoundError, Workspace } from './workspace'
import type { WorkspaceProblems } from './workspace-problems'

const REMEMBERED_CALLS = 256

const tabIdsOf = (workspace: Workspace): string =>
  workspace.projects.flatMap(({ tabs }) => tabs.map((tab) => tab.config.paneId)).join()

const makeOncePerCall = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const calls = new Map<string, Fiber.Fiber<unknown, unknown>>()
  return <A, E>(call: PluginCallAttempt, effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.gen(function* () {
      const known = calls.get(call.id)
      if (known !== undefined) {
        yield* Effect.logDebug('Joined a resent workspace command', { id: call.id })
        return yield* Fiber.join(known as Fiber.Fiber<A, E>)
      }
      const fiber = yield* Effect.forkIn(effect, scope)
      calls.set(call.id, fiber)
      if (calls.size > REMEMBERED_CALLS) {
        const oldest = calls.keys().next()
        if (!oldest.done) calls.delete(oldest.value)
      }
      return yield* Fiber.join(fiber)
    })
})

const warnOnFailure =
  (command: string, target: Record<string, unknown>) =>
  <E>(effect: Effect.Effect<void, E>): Effect.Effect<void> =>
    effect.pipe(
      Effect.catch((issue) => Effect.logWarning(`Failed to apply ${command}`, { ...target, issue }))
    )

const treatGoneTabAsDone =
  (command: string) =>
  <E>(effect: Effect.Effect<void, TabNotFoundError | E>) =>
    effect.pipe(
      Effect.catchIf(
        (error): error is TabNotFoundError => Predicate.isTagged(error, 'TabNotFoundError'),
        (error) => Effect.logInfo(`${command} found no tab to change`, { paneId: error.paneId })
      )
    )

const workspaceUpdates = (changes: Stream.Stream<Workspace>) =>
  changes.pipe(
    Stream.mapAccum(
      () => false,
      (sent, workspace) =>
        [
          true,
          [sent ? WorkspaceUpdated.make({ workspace }) : WorkspaceSnapshot.make({ workspace })]
        ] as const
    )
  )

/**
 * Serves every call of `./calls` from the plugin's services, for as long as the scope it runs in
 * is open. A command applies once per call id. Call it once from the Host entry.
 */
export const serveWorkspaceCalls = Effect.fnUntraced(function* (
  ctx: HostPluginContext,
  services: {
    readonly workspace: PaneWorkspace['Service']
    readonly problems: WorkspaceProblems['Service']
    readonly saveStatus: SaveStatusFeed['Service']
    readonly onEvent: OnEvent
  }
) {
  const { workspace, problems, saveStatus, onEvent } = services
  const once = yield* makeOncePerCall

  yield* ctx.serve(CreateTab, (request, call) =>
    once(
      call,
      workspace
        .createTab(request, onEvent)
        .pipe(
          Effect.catch((issue) =>
            Effect.logWarning('Failed to create tab', { paneId: request.paneId, issue }).pipe(
              Effect.andThen(
                Effect.fail(new CreateTabFailed({ paneId: request.paneId, reason: String(issue) }))
              )
            )
          )
        )
    )
  )
  yield* ctx.serve(MoveProject, ({ projectId, toIndex }, call) =>
    once(
      call,
      workspace.moveProject(projectId, toIndex).pipe(warnOnFailure('MoveProject', { projectId }))
    )
  )
  yield* ctx.serve(RenameTab, ({ paneId, name }, call) =>
    once(call, workspace.renameTab(paneId, name).pipe(warnOnFailure('RenameTab', { paneId })))
  )
  yield* ctx.serve(SelectTab, ({ paneId }, call) =>
    once(call, workspace.selectTab(paneId, onEvent).pipe(warnOnFailure('SelectTab', { paneId })))
  )
  yield* ctx.serve(SetThinkingLevel, ({ paneId, level }, call) =>
    once(
      call,
      workspace.setThinkingLevel(paneId, level).pipe(warnOnFailure('SetThinkingLevel', { paneId }))
    )
  )
  yield* ctx.serve(SetPermissionMode, ({ paneId, mode }, call) =>
    once(
      call,
      workspace.setPermissionMode(paneId, mode).pipe(warnOnFailure('SetPermissionMode', { paneId }))
    )
  )
  yield* ctx.serve(SetModel, ({ paneId, model }, call) =>
    once(call, workspace.setModel(paneId, model).pipe(warnOnFailure('SetModel', { paneId })))
  )
  yield* ctx.serve(GetWorkspace, () => workspace.getWorkspace)
  yield* ctx.serve(RegisterProject, ({ projectId, directory }) =>
    workspace.registerProject(projectId, directory)
  )
  yield* ctx.serve(ListImportableSessions, ({ projectId }) =>
    workspace.listImportableSessions(projectId)
  )
  yield* ctx.serve(ImportSessions, ({ projectId, sessionIds }, call) =>
    once(call, workspace.importSessions(projectId, sessionIds))
  )
  yield* ctx.serve(RemoveProject, ({ projectId, force }) =>
    workspace.removeProject(projectId, force)
  )
  yield* ctx.serve(ArchiveTab, ({ paneId }) =>
    workspace.archiveTab(paneId).pipe(treatGoneTabAsDone('ArchiveTab'))
  )
  yield* ctx.serve(DeleteTab, ({ paneId }) =>
    workspace.deleteTab(paneId).pipe(treatGoneTabAsDone('DeleteTab'))
  )
  yield* ctx.serve(UnarchiveTab, ({ paneId }) =>
    workspace.unarchiveTab(paneId).pipe(treatGoneTabAsDone('UnarchiveTab'))
  )
  yield* ctx.serve(ListWorkspaceProblems, () => problems.list)

  const revision = yield* SubscriptionRef.make(0)
  const relisted = SubscriptionRef.update(revision, (count) => count + 1)
  yield* ctx.serve(DeleteUnreadableRow, (row) =>
    problems.deleteUnreadable(row).pipe(Effect.andThen(relisted))
  )
  yield* ctx.serve(ResolveImportConflict, ({ agentId, resolution }) =>
    problems.resolveImportConflict(agentId, resolution).pipe(Effect.andThen(relisted))
  )

  yield* ctx.serve(FollowWorkspace, () => workspaceUpdates(workspace.changes))
  yield* ctx.serve(FollowWorkspaceProblems, () =>
    Stream.merge(
      SubscriptionRef.changes(revision),
      workspace.changes.pipe(Stream.map(tabIdsOf), Stream.changes)
    ).pipe(
      Stream.mapEffect(() => Effect.option(problems.list)),
      Stream.filter(Option.isSome),
      Stream.map((listed) => listed.value),
      Stream.changesWith((previous, next) => Equal.equals(previous, next))
    )
  )
  yield* ctx.serve(FollowSaveStatus, () =>
    saveStatus.changes.pipe(Stream.map((problem) => ({ problem })))
  )
})
