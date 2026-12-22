import { AgentArchived, AgentUnarchived } from '@shared/domain/agent-event'
import { agentNameFromTitle, generateAgentName } from '@shared/domain/agent-name'
import { Errored } from '@shared/domain/attention'
import {
  DEFAULT_PERMISSION_MODE,
  DEFAULT_THINKING_LEVEL,
  type PaneId,
  type PermissionMode,
  type SessionId,
  type ThinkingLevel
} from '@shared/domain/pane'
import {
  type AgentName,
  type CreateTabRequest,
  DirectoryNotFoundError,
  EMPTY_WORKSPACE,
  type ImportableSession,
  type Project,
  type ProjectAlreadyRegisteredError,
  ProjectId,
  ProjectNotFoundError,
  StoredProjectUnreadableError,
  type Tab,
  TabNotFoundError,
  type Workspace,
  WorktreeNotRemovedError,
  WorktreeNotRestoredError,
  WorktreeUnavailableError
} from '@shared/domain/project'
import {
  ProjectRemoved,
  type RemovalItem,
  type RemovalProgress,
  Removed,
  RemoveFailed,
  Removing,
  removalItemsOf
} from '@shared/domain/project-removal'
import { Uuid } from '@shared/domain/uuid'
import * as WorkspaceOps from '@shared/domain/workspace'
import {
  type IpcEvent,
  PaneAttentionChanged,
  WorkspaceChanged,
  WorkspaceSaveStatusChanged
} from '@shared/ipc/contract'
import { ServiceWithdrawnError } from '@shared/plugin/plugin-registry'
import {
  Context,
  Crypto,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Queue,
  Ref,
  Result,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef
} from 'effect'
import type { NonEmptyReadonlyArray } from 'effect/Array'
import { HostPlugins } from '../plugins/host-plugins'
import { EventHub } from './event-hub'
import { PathMoves } from './path-moves'
import { probeProject } from './project-directory'
import { RunEventLog } from './run-event-log'
import { RunsClient } from './runs-client'
import type { DiscoveredSession, RunChange, RunSpec, RunsNotLoadedError } from './runs-seam'
import { TabRenamer } from './tab-renamer'
import { WorkspaceFeed } from './workspace-feed'
import { type SaveOmission, WorkspaceStore } from './workspace-store'
import { type WorktreeCreateError, type WorktreeReattachError, withGitOps } from './worktrees-seam'

type OnEvent = (event: IpcEvent) => Effect.Effect<void>

/**
 * Service tag for the pane workspace: owns the registered projects, their tabs, the project
 * order and the visible tab, persists them, and opens and closes the run behind each tab (its run
 * id is its pane id) through {@link RunsClient}. It follows the run service's changes to store each
 * tab's session id and permission mode, and adds a tab for a run that asks for one. Every change it makes is published as
 * `WorkspaceChanged` on the {@link EventHub} before the call returns, so clients read workspace
 * state only from `getWorkspace` and that event.
 */
export class PaneWorkspace extends Context.Service<
  PaneWorkspace,
  {
    readonly getWorkspace: Effect.Effect<Workspace>
    /**
     * Registers `directory` as project `projectId` at the end of the project order, with no tabs.
     * The visible tab does not change. Succeeds unchanged when the same id already registered
     * it. Fails when another project registered the directory, when it is not an existing
     * directory, or when a stored project that could not be loaded has the directory.
     */
    readonly registerProject: (
      projectId: ProjectId,
      directory: string
    ) => Effect.Effect<
      void,
      ProjectAlreadyRegisteredError | DirectoryNotFoundError | StoredProjectUnreadableError
    >
    /**
     * The conversations the loaded agent adapters hold for the directory of project `projectId`
     * that no stored agent holds, newest first. Empty when the stored session ids cannot be read.
     * Fails for an unknown project or one being removed.
     */
    readonly listImportableSessions: (
      projectId: ProjectId
    ) => Effect.Effect<ReadonlyArray<ImportableSession>, ProjectNotFoundError>
    /**
     * Adds a tab that has not started to project `projectId` for each id in `sessionIds` that is
     * importable at the time of the call (see `listImportableSessions`), oldest first, and
     * returns how many tabs it added. An id no adapter reports, one a stored agent or a tab
     * already holds, and a repeated id add no tab. The visible tab does not change. Fails for an
     * unknown project or one being removed.
     */
    readonly importSessions: (
      projectId: ProjectId,
      sessionIds: NonEmptyReadonlyArray<SessionId>
    ) => Effect.Effect<number, ProjectNotFoundError>
    /**
     * Adds `tab` as a tab that has not started to the registered project with `project`'s
     * directory, registering `project` with it at the end of the project order when no project
     * has the directory. The visible tab does not change, and a tab with the same pane id leaves
     * the workspace unchanged. The caller ensures no stored agent holds the tab's session id or
     * worktree path. Fails when that project is being removed, or when a stored project that
     * could not be loaded has the directory.
     */
    readonly importTab: (
      project: Project,
      tab: Tab
    ) => Effect.Effect<void, ProjectNotFoundError | StoredProjectUnreadableError>
    /** Moves a project to `toIndex` in the project order. */
    readonly moveProject: (
      projectId: ProjectId,
      toIndex: number
    ) => Effect.Effect<void, ProjectNotFoundError>
    /**
     * Removes a project, streaming each step: every agent's session is stopped, then its
     * worktree and transcripts are deleted. The project is dropped once every item is removed;
     * when an item fails it stays, and a later call retries. With `force` the project is dropped
     * after its agents stop, and worktrees and transcripts are left on disk. The project
     * directory is never touched. While it runs, the project's tabs cannot be created, shown or
     * started.
     */
    readonly removeProject: (
      projectId: ProjectId,
      force: boolean
    ) => Stream.Stream<RemovalProgress, ProjectNotFoundError>
    /**
     * Starts an agent as a new tab of a project and shows it. A tab without a name is named
     * after its worktree branch, else gets a generated name. Fails before starting anything when
     * the project is unknown or being removed, or when a worktree is asked of a project that is
     * not a git repo.
     */
    readonly createTab: (
      request: CreateTabRequest,
      onEvent: OnEvent
    ) => Effect.Effect<
      void,
      | ProjectNotFoundError
      | WorktreeUnavailableError
      | WorktreeCreateError
      | WorktreeReattachError
      | RunsNotLoadedError
    >
    readonly renameTab: (paneId: PaneId, name: AgentName) => Effect.Effect<void, TabNotFoundError>
    /**
     * Archives a tab: stops its session, ends its run (`Runs.end`), removes its worktree, records
     * that it was archived, and marks it archived. Its branch, its worktree's path and branch, and its transcripts stay. Fails with `WorktreeNotRemovedError`, leaving the tab unarchived with
     * its session stopped, when the worktree is still on disk afterwards; a later call retries.
     * Fails with `TabNotFoundError` for an unknown tab, one whose project is being removed, or
     * one already being archived or deleted.
     */
    readonly archiveTab: (
      paneId: PaneId
    ) => Effect.Effect<void, TabNotFoundError | WorktreeNotRemovedError>
    /**
     * Deletes a tab: stops its session, ends its run unless the tab is archived, removes its
     * worktree, and drops the tab with every record dia keeps of it. Its branch and transcripts stay with git and the agent harness (ADR-0046).
     * When it was the visible tab, another tab is shown. Fails as {@link archiveTab} does, leaving
     * the tab in place.
     */
    readonly deleteTab: (
      paneId: PaneId
    ) => Effect.Effect<void, TabNotFoundError | WorktreeNotRemovedError>
    /**
     * Unarchives a tab: restores its worktree from its kept branch at its original path (or checks
     * that its working directory exists, for a tab with no worktree), records that it was
     * unarchived, and marks it not archived. Starts no session, and does nothing for a tab that is
     * not archived. Fails with `WorktreeNotRestoredError`, leaving the tab archived with no event
     * written, and with `TabNotFoundError` for an unknown tab, one whose project is being removed,
     * or one being archived, deleted or unarchived.
     */
    readonly unarchiveTab: (
      paneId: PaneId
    ) => Effect.Effect<void, TabNotFoundError | WorktreeNotRestoredError>
    /**
     * Shows the tab of `paneId`, or no tab for `null`, and opens the shown tab's run when it is not
     * running and the tab is not archived: it continues the recorded session, or starts a new
     * conversation for a tab with none. Fails for an unknown tab, or one
     * whose project is being removed or which is being archived or deleted.
     */
    readonly selectTab: (
      paneId: PaneId | null,
      onEvent: OnEvent
    ) => Effect.Effect<void, TabNotFoundError>
    /** Stores a tab's thinking level and, when its session runs, applies it from the next turn. */
    readonly setThinkingLevel: (
      paneId: PaneId,
      level: ThinkingLevel
    ) => Effect.Effect<void, TabNotFoundError>
    /** Stores a tab's permission mode and, when its session runs, applies it at once. */
    readonly setPermissionMode: (
      paneId: PaneId,
      mode: PermissionMode
    ) => Effect.Effect<void, TabNotFoundError>
    /** Stores a tab's model and, when its session runs, makes its next turn use it. */
    readonly setModel: (paneId: PaneId, model: string) => Effect.Effect<void, TabNotFoundError>
    /**
     * Resumes a cold tab's Agent SDK session, streaming its events through `onEvent`. A no-op
     * when the session already runs, when the tab is unknown or its project is being removed, or
     * when it has no recorded session. Handles its own failures -- a gone non-worktree working
     * directory, or a spawn/reattach failure -- by logging and emitting an `Errored` attention
     * event rather than failing the effect.
     */
    readonly resumePane: (paneId: PaneId, onEvent: OnEvent) => Effect.Effect<void>
  }
>()('PaneWorkspace') {}

const WORKTREES_PLUGIN_NOT_LOADED = 'Load the worktrees plugin to remove this worktree'

const SAVE_FAILED =
  'dia could not save your workspace. Changes since the last save will be lost when dia closes.'

const omissionsText = (omissions: ReadonlyArray<SaveOmission>): string | null =>
  omissions.length === 0
    ? null
    : omissions
        .map(
          ({ tab, value, heldBy }) =>
            `Thread "${tab}" was saved without its ${value === 'session' ? 'new session' : value}, which thread "${heldBy}" holds.`
        )
        .join(' ')

const tabCount = (workspace: Workspace, projectId: ProjectId): number =>
  workspace.projects.find((entry) => entry.project.projectId === projectId)?.tabs.length ?? 0

const gitOpsFailureText = (failure: ServiceWithdrawnError | { readonly cause: unknown }) =>
  failure instanceof ServiceWithdrawnError ? failure.message : String(failure.cause)

/**
 * The live {@link PaneWorkspace} layer. On construction it loads the persisted workspace
 * (sessions stay cold -- no processes are spawned here) and shows the first tab when none is
 * visible; with nothing persisted it starts empty. Requires {@link RunsClient}, {@link WorkspaceStore},
 * {@link RunEventLog}, {@link EventHub},
 * {@link HostPlugins} (for the worktree service), {@link WorkspaceFeed} (which it keeps current),
 * {@link TabRenamer} (which it fills with its `renameTab`),
 * {@link PathMoves} (it rewrites tab paths under each moved folder, as the path owner `host:workspace`),
 * `FileSystem`, `Path` and `Crypto`.
 */
export const PaneWorkspaceLive = Layer.effect(
  PaneWorkspace,
  Effect.gen(function* () {
    const runs = yield* RunsClient
    const store = yield* WorkspaceStore
    const runEvents = yield* RunEventLog
    const hub = yield* EventHub
    const plugins = yield* HostPlugins
    const pathMoves = yield* PathMoves
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const crypto = yield* Crypto.Crypto

    const persisted = yield* store.load
    const initial = Option.match(persisted, {
      onNone: () => EMPTY_WORKSPACE,
      onSome: WorkspaceOps.withDefaultVisibleTab
    })

    const workspaceRef = yield* WorkspaceFeed
    const tabRenamer = yield* TabRenamer
    yield* SubscriptionRef.set(workspaceRef, initial)
    const removingRef = yield* Ref.make<ReadonlySet<ProjectId>>(new Set())
    const retiringRef = yield* Ref.make<ReadonlySet<PaneId>>(new Set())
    const pendingSessions = new Map<PaneId, SessionId>()
    const mutationLock = yield* Semaphore.make(1)
    const sessionStartLock = yield* Semaphore.make(1)

    const saveProblemRef = yield* Ref.make<string | null>(null)

    const reportSave = Effect.fnUntraced(function* (
      problem: string | null,
      omissions: ReadonlyArray<SaveOmission>
    ) {
      const previous = yield* Ref.getAndSet(saveProblemRef, problem)
      if (omissions.length > 0 && problem !== previous) {
        yield* Effect.logError('Saved the workspace without values other tabs hold', { omissions })
      }
      yield* hub.publish(WorkspaceSaveStatusChanged.make({ problem }))
    })

    const save = (workspace: Workspace) =>
      store.save(workspace).pipe(
        Effect.matchEffect({
          onSuccess: (omissions) => reportSave(omissionsText(omissions), omissions),
          onFailure: (cause) =>
            Effect.logError('Failed to persist workspace', { cause }).pipe(
              Effect.andThen(reportSave(SAVE_FAILED, []))
            )
        })
      )

    const mutate = <E>(
      operation: string,
      apply: (workspace: Workspace, removing: ReadonlySet<ProjectId>) => Result.Result<Workspace, E>
    ): Effect.Effect<void, E> =>
      mutationLock.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* SubscriptionRef.get(workspaceRef)
          const next = apply(current, yield* Ref.get(removingRef))
          if (Result.isFailure(next)) {
            yield* Effect.logDebug('Workspace change refused', { operation, error: next.failure })
            return yield* Effect.fail(next.failure)
          }
          if (next.success === current) return
          yield* SubscriptionRef.set(workspaceRef, next.success)
          yield* save(next.success)
          yield* hub.publish(WorkspaceChanged.make({ workspace: next.success }))
          yield* Effect.logDebug('Workspace changed', { operation })
        })
      )

    yield* pathMoves.subscribe('host:workspace', (move) =>
      mutate<never>('pathsMoved', (workspace) =>
        Result.succeed(WorkspaceOps.movePaths(workspace, move))
      )
    )

    const projectOfTab = (paneId: PaneId) =>
      Effect.map(SubscriptionRef.get(workspaceRef), (workspace) =>
        Result.map(WorkspaceOps.tabOf(workspace, paneId), (found) => found.project.projectId)
      )

    const isRemovingTab = (paneId: PaneId) =>
      Effect.gen(function* () {
        if ((yield* Ref.get(retiringRef)).has(paneId)) return true
        const projectId = yield* projectOfTab(paneId)
        const removing = yield* Ref.get(removingRef)
        return Result.isSuccess(projectId) && removing.has(projectId.success)
      })

    const recordSessionId = (paneId: PaneId, sessionId: Option.Option<SessionId>) =>
      mutate<never>('recordSession', (workspace) => {
        const next = WorkspaceOps.recordSession(workspace, paneId, sessionId)
        if (Result.isSuccess(next)) return Result.succeed(next.success)
        Option.match(sessionId, {
          onNone: () => pendingSessions.delete(paneId),
          onSome: (id) => pendingSessions.set(paneId, id)
        })
        return Result.succeed(workspace)
      }).pipe(
        Effect.andThen(
          Effect.logDebug('Recorded or cleared a session id, or held it for a tab not added yet', {
            paneId,
            cleared: Option.isNone(sessionId)
          })
        )
      )

    const recordPermissionMode = (paneId: PaneId, mode: PermissionMode) =>
      mutate('recordPermissionMode', (workspace) =>
        WorkspaceOps.updateTabConfig(workspace, paneId, { permissionMode: mode })
      ).pipe(
        Effect.catchTag('TabNotFoundError', () =>
          Effect.logWarning('Received permission mode for an unknown tab', { paneId })
        )
      )

    const getWorkspace = SubscriptionRef.get(workspaceRef)

    const importedTab = Effect.fn('PaneWorkspace.importedTab')(function* (
      directory: string,
      session: DiscoveredSession
    ) {
      const paneId = Uuid.make(yield* crypto.randomUUIDv4().pipe(Effect.orDie))
      const name = yield* Option.match(agentNameFromTitle(session.title), {
        onSome: Effect.succeed,
        onNone: () => generateAgentName
      })
      return {
        name,
        config: {
          paneId,
          cwd: directory,
          model: session.model,
          backend: session.backend,
          thinkingLevel: DEFAULT_THINKING_LEVEL,
          permissionMode: DEFAULT_PERMISSION_MODE
        },
        sessionId: session.sessionId,
        archived: false
      } satisfies Tab
    })

    const importableSessions = Effect.fn('PaneWorkspace.importableSessions')(function* (
      directory: string
    ) {
      const discovered = yield* runs.discoverSessions(directory)
      if (discovered.length === 0) return discovered
      const stored = yield* store.sessionIds.pipe(Effect.option)
      if (Option.isNone(stored)) {
        yield* Effect.logWarning(
          'Found no importable sessions: the stored session ids could not be read',
          {
            directory,
            discovered: discovered.length
          }
        )
        return []
      }
      const skipped = discovered.filter((session) => stored.value.has(session.sessionId))
      if (skipped.length > 0) {
        yield* Effect.logInfo('Skipped discovered sessions another agent already recorded', {
          directory,
          sessionIds: skipped.map((session) => session.sessionId)
        })
      }
      return discovered.filter((session) => !stored.value.has(session.sessionId))
    })

    const storedDirectoryKeys = (directory: string) =>
      store.directoryKeys.pipe(
        Effect.tapError((cause) =>
          Effect.logWarning('Refused a directory: the stored directory keys could not be read', {
            directory,
            cause
          })
        ),
        Effect.mapError(() => new StoredProjectUnreadableError({ directory }))
      )

    const isStoredProjectUnreadable = Schema.is(StoredProjectUnreadableError)

    const warnStoredProjectUnreadable = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.tapError(effect, (error) =>
        isStoredProjectUnreadable(error)
          ? Effect.logWarning('Refused a directory a stored project that could not be loaded has', {
              directory: error.directory
            })
          : Effect.void
      )

    const heldByUnloadedProject = (
      workspace: Workspace,
      stored: ReadonlySet<string>,
      project: Project
    ) =>
      stored.has(project.directoryKey) &&
      !workspace.projects.some(
        (candidate) => candidate.project.directoryKey === project.directoryKey
      )

    const registerProject = Effect.fn('PaneWorkspace.registerProject')(function* (
      projectId: ProjectId,
      directory: string
    ) {
      const info = yield* fs.stat(directory).pipe(Effect.option)
      if (Option.isNone(info) || info.value.type !== 'Directory') {
        return yield* new DirectoryNotFoundError({ directory })
      }
      const project = yield* probeProject(projectId, directory).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path)
      )
      const stored = yield* storedDirectoryKeys(project.directory)
      yield* mutate<ProjectAlreadyRegisteredError | StoredProjectUnreadableError>(
        'registerProject',
        (workspace) =>
          heldByUnloadedProject(workspace, stored, project)
            ? Result.fail(new StoredProjectUnreadableError({ directory: project.directory }))
            : WorkspaceOps.addProject(workspace, project)
      ).pipe(warnStoredProjectUnreadable)
      yield* Effect.logInfo('Registered project', { projectId, directory })
    })

    const importTarget = Effect.fn('PaneWorkspace.importTarget')(function* (projectId: ProjectId) {
      const workspace = yield* SubscriptionRef.get(workspaceRef)
      const entry = workspace.projects.find(
        (candidate) => candidate.project.projectId === projectId
      )
      if (entry === undefined || (yield* Ref.get(removingRef)).has(projectId)) {
        return yield* new ProjectNotFoundError({ projectId })
      }
      return entry.project
    })

    const listImportableSessions = Effect.fn('PaneWorkspace.listImportableSessions')(function* (
      projectId: ProjectId
    ) {
      const project = yield* importTarget(projectId)
      const sessions = yield* importableSessions(project.directory)
      yield* Effect.logDebug('Listed importable sessions', {
        directory: project.directory,
        listed: sessions.length
      })
      return [...sessions]
        .sort((a, b) => b.startedAt - a.startedAt)
        .map(({ sessionId, title, startedAt }) => ({ sessionId, title, startedAt }))
    })

    const importSessions = Effect.fn('PaneWorkspace.importSessions')(function* (
      projectId: ProjectId,
      sessionIds: NonEmptyReadonlyArray<SessionId>
    ) {
      const project = yield* importTarget(projectId)
      const requested = new Set(sessionIds)
      const sessions = (yield* importableSessions(project.directory))
        .filter((session) => requested.has(session.sessionId))
        .sort((a, b) => a.startedAt - b.startedAt)
      const tabs = yield* Effect.forEach(sessions, (session) =>
        importedTab(project.directory, session)
      )
      let added = 0
      yield* mutate<ProjectNotFoundError>('importSessions', (workspace, removing) => {
        if (removing.has(projectId)) return Result.fail(new ProjectNotFoundError({ projectId }))
        const next = WorkspaceOps.addTabs(workspace, projectId, tabs)
        if (Result.isSuccess(next))
          added = tabCount(next.success, projectId) - tabCount(workspace, projectId)
        return next
      })
      yield* Effect.logInfo('Imported sessions', {
        projectId,
        requested: requested.size,
        added
      })
      return added
    })

    const importTab = Effect.fn('PaneWorkspace.importTab')(function* (project: Project, tab: Tab) {
      const stored = yield* storedDirectoryKeys(project.directory)
      yield* mutate<ProjectNotFoundError | StoredProjectUnreadableError>(
        'importTab',
        (workspace, removing) => {
          if (Result.isSuccess(WorkspaceOps.tabOf(workspace, tab.config.paneId))) {
            return Result.succeed(workspace)
          }
          if (heldByUnloadedProject(workspace, stored, project)) {
            return Result.fail(new StoredProjectUnreadableError({ directory: project.directory }))
          }
          const entry = workspace.projects.find(
            (candidate) => candidate.project.directoryKey === project.directoryKey
          )
          if (entry === undefined) {
            return Result.succeed({
              ...workspace,
              projects: [...workspace.projects, { project, tabs: [tab] }]
            })
          }
          if (removing.has(entry.project.projectId)) {
            return Result.fail(new ProjectNotFoundError({ projectId: entry.project.projectId }))
          }
          return Result.map(
            WorkspaceOps.addTab(workspace, entry.project.projectId, tab),
            (next) => ({
              ...next,
              visibleTab: workspace.visibleTab
            })
          )
        }
      ).pipe(warnStoredProjectUnreadable)
      yield* Effect.logInfo('Imported a tab', {
        paneId: tab.config.paneId,
        directory: project.directory
      })
    })

    const moveProject = (projectId: ProjectId, toIndex: number) =>
      mutate('moveProject', (workspace) => WorkspaceOps.moveProject(workspace, projectId, toIndex))

    const removeWorktree = Effect.fn('PaneWorkspace.removeWorktree')(function* (
      paneId: PaneId,
      worktree: NonNullable<Tab['config']['worktree']>
    ) {
      const stillThere = () => fs.exists(worktree.path).pipe(Effect.orElseSucceed(() => true))
      if (!(yield* stillThere())) return Option.none<string>()
      const removal = yield* withGitOps(plugins, (gitOps) =>
        gitOps.releaseWorktree(worktree, paneId)
      ).pipe(Effect.result)
      if (Result.isSuccess(removal)) {
        if (Option.isNone(removal.success)) return Option.some(WORKTREES_PLUGIN_NOT_LOADED)
        const outcome = removal.success.value
        if (outcome._tag === 'WorktreeKept') {
          yield* Effect.logInfo(
            'Left the worktree for the user to decide on Settings › Worktrees',
            {
              paneId,
              path: worktree.path,
              changedFiles: outcome.changedFiles
            }
          )
        }
        return Option.none<string>()
      }
      if (!(yield* stillThere())) return Option.none<string>()
      return Option.some(`Could not remove the worktree: ${gitOpsFailureText(removal.failure)}`)
    })

    const discardCreatedRun = Effect.fn('PaneWorkspace.discardCreatedRun')(function* (
      paneId: PaneId,
      worktree: Tab['config']['worktree']
    ) {
      yield* runs.retire(paneId, 'deleted')
      if (worktree === undefined) return
      const failure = yield* removeWorktree(paneId, worktree)
      if (Option.isSome(failure)) {
        yield* Effect.logWarning('Left the worktree of a tab that was not added', {
          paneId,
          path: worktree.path,
          reason: failure.value
        })
      }
    })

    const removeProjectItems = Effect.fn('PaneWorkspace.removeProjectItems')(function* (
      tabs: ReadonlyArray<Tab>,
      force: boolean,
      emit: (progress: RemovalProgress) => Effect.Effect<void>
    ) {
      let failures = 0
      const removeItem = (item: RemovalItem, run: Effect.Effect<Option.Option<string>>) =>
        Effect.gen(function* () {
          yield* emit(Removing.make({ item }))
          const failure = yield* run
          if (Option.isSome(failure)) {
            failures += 1
            yield* Effect.logWarning('Failed to remove a project item', {
              item,
              reason: failure.value
            })
            yield* emit(RemoveFailed.make({ item, reason: failure.value }))
          } else {
            yield* emit(Removed.make({ item }))
          }
        })

      const removalOf = (tab: Tab, item: RemovalItem): Effect.Effect<Option.Option<string>> => {
        switch (item._tag) {
          case 'AgentItem':
            return (tab.archived ? Effect.void : runs.end(item.paneId)).pipe(
              Effect.andThen(runs.retire(item.paneId, 'deleted')),
              Effect.scoped,
              Effect.as(Option.none<string>())
            )
          case 'WorktreeItem':
            return tab.config.worktree === undefined
              ? Effect.succeed(Option.none<string>())
              : removeWorktree(tab.config.paneId, tab.config.worktree)
        }
      }

      for (const tab of tabs) {
        for (const item of removalItemsOf(tab)) {
          if (force && item._tag !== 'AgentItem') continue
          yield* removeItem(item, removalOf(tab, item))
        }
      }
      return failures
    })

    const markRemoving = (projectId: ProjectId) =>
      mutationLock.withPermits(1)(
        Effect.gen(function* () {
          const workspace = yield* SubscriptionRef.get(workspaceRef)
          const removing = yield* Ref.get(removingRef)
          const entry = workspace.projects.find(
            (candidate) => candidate.project.projectId === projectId
          )
          if (entry === undefined || removing.has(projectId)) {
            return yield* new ProjectNotFoundError({ projectId })
          }
          yield* Ref.set(removingRef, new Set([...removing, projectId]))
          return entry
        })
      )

    const clearRemoving = (projectId: ProjectId) =>
      Ref.update(removingRef, (removing) => {
        const next = new Set(removing)
        next.delete(projectId)
        return next
      })

    const runRemoval = Effect.fn('PaneWorkspace.runRemoval')(function* (
      projectId: ProjectId,
      force: boolean,
      emit: (progress: RemovalProgress) => Effect.Effect<void>
    ) {
      const entry = yield* markRemoving(projectId)
      yield* Effect.gen(function* () {
        yield* mutate('moveVisibleTabOff', (workspace) =>
          WorkspaceOps.moveVisibleTabOff(workspace, projectId)
        )
        const failures = yield* removeProjectItems(entry.tabs, force, emit)
        if (failures > 0 && !force) {
          yield* Effect.logWarning('Project removal left items on disk', { projectId, failures })
          return
        }
        yield* mutate('removeProject', (workspace) =>
          WorkspaceOps.removeProject(workspace, projectId)
        )
        yield* emit(ProjectRemoved.make({}))
        yield* Effect.logInfo('Removed project', { projectId, force })
      }).pipe(Effect.ensuring(clearRemoving(projectId)))
    })

    const removeProject = (projectId: ProjectId, force: boolean) =>
      Stream.callback<RemovalProgress, ProjectNotFoundError>((queue) =>
        runRemoval(projectId, force, (progress) =>
          Queue.offer(queue, progress).pipe(Effect.asVoid)
        ).pipe(
          Effect.matchEffect({
            onFailure: (error) => Queue.fail(queue, error),
            onSuccess: () => Queue.end(queue)
          })
        )
      )

    const createTab = Effect.fn('PaneWorkspace.createTab')(function* (
      request: CreateTabRequest,
      _onEvent: OnEvent
    ) {
      const { projectId, paneId } = request
      const workspace = yield* SubscriptionRef.get(workspaceRef)
      const entry = workspace.projects.find(
        (candidate) => candidate.project.projectId === projectId
      )
      if (entry === undefined || (yield* Ref.get(removingRef)).has(projectId)) {
        return yield* new ProjectNotFoundError({ projectId })
      }
      if (request.worktree !== null && !entry.project.isGitRepo) {
        return yield* new WorktreeUnavailableError({ projectId })
      }

      const config = yield* runs
        .open({
          runId: paneId,
          sourceCwd: entry.project.directory,
          model: request.model,
          backend: request.backend,
          thinkingLevel: request.thinkingLevel,
          permissionMode: request.permissionMode,
          worktree:
            request.worktree === null
              ? undefined
              : {
                  _tag: 'Create',
                  label: `Tab: ${request.name ?? entry.project.displayName}`,
                  ...(request.worktree.base === null ? {} : { base: request.worktree.base })
                },
          resume: Option.none()
        })
        .pipe(Effect.catchTag('RunEndingError', (error) => Effect.die(error)))

      const name = request.name ?? (yield* generateAgentName)
      yield* mutate('addTab', (current, removing) => {
        if (removing.has(projectId)) return Result.fail(new ProjectNotFoundError({ projectId }))
        const sessionId = pendingSessions.get(paneId)
        pendingSessions.delete(paneId)
        const tab: Tab =
          sessionId === undefined
            ? { name, config, archived: false }
            : { name, config, sessionId, archived: false }
        return WorkspaceOps.addTab(current, projectId, tab)
      }).pipe(Effect.onError(() => discardCreatedRun(paneId, config.worktree)))
      yield* Effect.logInfo('Created tab', { projectId, paneId, name })
      if (request.firstMessage !== null) {
        const { text, attachments } = request.firstMessage
        yield* runs.send(paneId, text, 'queue', attachments)
        yield* Effect.logInfo('Sent the first message to the new tab', { paneId })
      }
    })

    const renameTab = (paneId: PaneId, name: AgentName) =>
      mutate('renameTab', (workspace) => WorkspaceOps.renameTab(workspace, paneId, name))
    yield* Ref.set(tabRenamer, Option.some(renameTab))

    const markRetiring = (paneId: PaneId) =>
      mutationLock.withPermits(1)(
        Effect.gen(function* () {
          const found = WorkspaceOps.tabOf(yield* SubscriptionRef.get(workspaceRef), paneId)
          if (Result.isFailure(found) || (yield* isRemovingTab(paneId))) {
            return yield* new TabNotFoundError({ paneId })
          }
          yield* Ref.update(retiringRef, (retiring) => new Set([...retiring, paneId]))
          return found.success.tab
        })
      )

    const clearRetiring = (paneId: PaneId) =>
      Ref.update(retiringRef, (retiring) => {
        const next = new Set(retiring)
        next.delete(paneId)
        return next
      })

    const recordEvent = (paneId: PaneId, event: AgentArchived | AgentUnarchived) =>
      runEvents.append(paneId, [{ event }]).pipe(
        Effect.catch((cause) =>
          Effect.logError('Could not record an archive change of a tab', {
            paneId,
            event: event._tag,
            cause
          })
        )
      )

    const retireTab = Effect.fn('PaneWorkspace.retireTab')(function* (
      paneId: PaneId,
      operation: 'archiveTab' | 'deleteTab',
      apply: (workspace: Workspace, paneId: PaneId) => Result.Result<Workspace, TabNotFoundError>
    ) {
      const tab = yield* markRetiring(paneId)
      yield* Effect.gen(function* () {
        if (operation === 'archiveTab' && tab.archived) {
          yield* Effect.logInfo('Left a tab that is already archived as it was', { paneId })
          return
        }
        yield* sessionStartLock.withPermits(1)(runs.close(paneId))
        if (!tab.archived) yield* runs.end(paneId)
        const worktree = tab.archived ? undefined : tab.config.worktree
        if (worktree !== undefined) {
          const failure = yield* removeWorktree(paneId, worktree)
          if (Option.isSome(failure)) {
            yield* Effect.logWarning('Left a tab in place; its worktree was not removed', {
              paneId,
              operation,
              reason: failure.value
            })
            return yield* new WorktreeNotRemovedError({
              paneId,
              path: worktree.path,
              reason: failure.value
            })
          }
        }
        if (operation === 'archiveTab') yield* recordEvent(paneId, AgentArchived.make({}))
        yield* mutate(operation, (workspace) => apply(workspace, paneId))
        yield* runs.retire(paneId, operation === 'archiveTab' ? 'archived' : 'deleted')
        yield* Effect.logInfo(operation === 'archiveTab' ? 'Archived tab' : 'Deleted tab', {
          paneId,
          removedWorktree: worktree?.path
        })
      }).pipe(Effect.scoped, Effect.ensuring(clearRetiring(paneId)))
    })

    const archiveTab = (paneId: PaneId) => retireTab(paneId, 'archiveTab', WorkspaceOps.archiveTab)

    const deleteTab = (paneId: PaneId) => retireTab(paneId, 'deleteTab', WorkspaceOps.deleteTab)

    const restoreDirectory = Effect.fn('PaneWorkspace.restoreDirectory')(function* (tab: Tab) {
      const { paneId, cwd, worktree } = tab.config
      const notRestored = (reason: string) =>
        Effect.logWarning('Left a tab archived; its working directory was not restored', {
          paneId,
          reason
        }).pipe(
          Effect.andThen(
            Effect.fail(
              new WorktreeNotRestoredError({ paneId, path: worktree?.path ?? cwd, reason })
            )
          )
        )
      if (worktree === undefined) {
        const exists = yield* fs.exists(cwd).pipe(Effect.orElseSucceed(() => false))
        if (!exists) return yield* notRestored(`The working directory ${cwd} no longer exists`)
        return
      }
      const existed = yield* fs.exists(worktree.path).pipe(Effect.orElseSucceed(() => true))
      const reattached = yield* withGitOps(plugins, (gitOps) =>
        gitOps.reattachWorktree(worktree, paneId)
      ).pipe(Effect.catch((failure) => notRestored(gitOpsFailureText(failure))))
      if (Option.isNone(reattached)) {
        return yield* notRestored('Load the worktrees plugin to restore this worktree')
      }
      if (!existed) yield* runs.markDirectoryCreated(paneId)
    })

    const unarchiveTab = Effect.fn('PaneWorkspace.unarchiveTab')(function* (paneId: PaneId) {
      const tab = yield* markRetiring(paneId)
      yield* Effect.gen(function* () {
        if (!tab.archived) {
          yield* Effect.logInfo('Left a tab that is not archived as it was', { paneId })
          return
        }
        yield* restoreDirectory(tab)
        yield* recordEvent(paneId, AgentUnarchived.make({}))
        yield* mutate('unarchiveTab', (workspace) => WorkspaceOps.unarchiveTab(workspace, paneId))
        yield* Effect.logInfo('Unarchived tab', {
          paneId,
          restoredWorktree: tab.config.worktree?.path
        })
      }).pipe(Effect.ensuring(clearRetiring(paneId)))
    })

    const setThinkingLevel = Effect.fn('PaneWorkspace.setThinkingLevel')(function* (
      paneId: PaneId,
      level: ThinkingLevel
    ) {
      yield* mutate('setThinkingLevel', (workspace) =>
        WorkspaceOps.updateTabConfig(workspace, paneId, { thinkingLevel: level })
      )
      yield* runs.setThinkingLevel(paneId, level)
    })

    const setPermissionMode = Effect.fn('PaneWorkspace.setPermissionMode')(function* (
      paneId: PaneId,
      mode: PermissionMode
    ) {
      yield* mutate('setPermissionMode', (workspace) =>
        WorkspaceOps.updateTabConfig(workspace, paneId, { permissionMode: mode })
      )
      yield* runs.setPermissionMode(paneId, mode)
    })

    const setModel = Effect.fn('PaneWorkspace.setModel')(function* (paneId: PaneId, model: string) {
      yield* mutate('setModel', (workspace) =>
        WorkspaceOps.updateTabConfig(workspace, paneId, { model })
      )
      yield* runs.setModel(paneId, model)
    })

    const emitErrored = (paneId: PaneId, onEvent: OnEvent, message: string) =>
      onEvent(
        PaneAttentionChanged.make({ paneId, attention: Errored.make({ error: { message } }) })
      )

    const startPaneSession = Effect.fn('PaneWorkspace.startPaneSession')(function* (
      paneId: PaneId,
      onEvent: OnEvent,
      startFresh: boolean
    ) {
      if (yield* runs.isLive(paneId)) return

      if (yield* isRemovingTab(paneId)) {
        yield* Effect.logWarning('Did not start a tab whose project is being removed', { paneId })
        return
      }
      const found = WorkspaceOps.tabOf(yield* SubscriptionRef.get(workspaceRef), paneId)
      if (Result.isFailure(found)) {
        yield* Effect.logWarning('Did not start an unknown tab', { paneId })
        return
      }

      const { config, sessionId, archived } = found.success.tab
      if (archived) {
        yield* Effect.logDebug('Did not start an archived tab', { paneId })
        return
      }
      if (sessionId === undefined && !startFresh) {
        yield* Effect.logDebug('resumePane skipped; tab has no session to resume', { paneId })
        return
      }
      if (config.worktree === undefined) {
        const exists = yield* fs.exists(config.cwd).pipe(Effect.orElseSucceed(() => false))
        if (!exists) {
          yield* Effect.logWarning('resumePane: tab working directory no longer exists', {
            paneId,
            cwd: config.cwd
          })
          yield* emitErrored(paneId, onEvent, `Working directory no longer exists: ${config.cwd}`)
          return
        }
      }

      const spec: RunSpec = {
        runId: paneId,
        sourceCwd: config.worktree?.sourceRepo ?? config.cwd,
        model: config.model,
        backend: config.backend,
        thinkingLevel: config.thinkingLevel,
        permissionMode: config.permissionMode,
        worktree:
          config.worktree !== undefined ? { _tag: 'Reattach', info: config.worktree } : undefined,
        resume: Option.fromUndefinedOr(sessionId)
      }

      const result = yield* runs.open(spec).pipe(Effect.result)

      if (Result.isFailure(result)) {
        yield* Effect.logError('Failed to resume tab', { paneId, cause: result.failure })
        yield* emitErrored(paneId, onEvent, `Failed to resume pane: ${String(result.failure)}`)
      }
    })

    const resumePane = (paneId: PaneId, onEvent: OnEvent) =>
      sessionStartLock.withPermits(1)(startPaneSession(paneId, onEvent, false))

    const selectTab = Effect.fn('PaneWorkspace.selectTab')(function* (
      paneId: PaneId | null,
      onEvent: OnEvent
    ) {
      if (paneId !== null && (yield* isRemovingTab(paneId))) {
        return yield* new TabNotFoundError({ paneId })
      }
      yield* mutate('selectTab', (workspace) => WorkspaceOps.selectTab(workspace, paneId))
      if (paneId !== null) {
        yield* sessionStartLock.withPermits(1)(startPaneSession(paneId, onEvent, true))
      }
    })

    const showRunInTab = Effect.fn('PaneWorkspace.showRunInTab')(function* (
      change: Extract<RunChange, { _tag: 'RunTabRequested' }>
    ) {
      const workspace = yield* SubscriptionRef.get(workspaceRef)
      const registered = workspace.projects.find(
        (entry) => entry.project.directory === change.projectDirectory
      )?.project
      const project =
        registered ??
        (yield* probeProject(
          ProjectId.make(yield* crypto.randomUUIDv4().pipe(Effect.orDie)),
          change.projectDirectory
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path)
        ))
      const name = change.name ?? (yield* generateAgentName)
      const tab: Tab = {
        name,
        ...(change.owner === undefined ? {} : { owner: change.owner.plugin }),
        config: {
          paneId: change.runId,
          cwd: change.directory,
          model: change.model,
          backend: change.backend,
          thinkingLevel: change.thinkingLevel,
          permissionMode: change.permissionMode,
          ...(change.worktree === null ? {} : { worktree: change.worktree })
        },
        ...(change.sessionId === null ? {} : { sessionId: change.sessionId }),
        archived: false
      }
      yield* importTab(project, tab)
      const owner = change.owner
      if (owner !== undefined) {
        yield* mutate<never>('claimRunTab', (current) =>
          Result.succeed(WorkspaceOps.claimTab(current, change.runId, owner, name))
        )
      }
      if (change.select) {
        yield* mutate('showRunTab', (current) => WorkspaceOps.selectTab(current, change.runId))
      }
      yield* Effect.logInfo('Showed a run in a tab', {
        runId: change.runId,
        projectId: project.projectId,
        selected: change.select
      })
    })

    const followRunChange = (change: RunChange): Effect.Effect<void> => {
      switch (change._tag) {
        case 'RunSessionChanged':
          return recordSessionId(change.runId, Option.fromNullishOr(change.sessionId))
        case 'RunPermissionModeChanged':
          return recordPermissionMode(change.runId, change.mode)
        case 'RunTabRequested':
          return showRunInTab(change).pipe(
            Effect.catch((error) =>
              Effect.logWarning('Could not show a run in a tab', { runId: change.runId, error })
            )
          )
        case 'RunDeleted':
          return Effect.void
      }
    }

    yield* runs.changes.pipe(Stream.runForEach(followRunChange), Effect.forkScoped)

    return {
      getWorkspace,
      registerProject,
      listImportableSessions,
      importSessions,
      importTab,
      moveProject,
      removeProject,
      createTab,
      renameTab,
      archiveTab,
      deleteTab,
      unarchiveTab,
      selectTab,
      setThinkingLevel,
      setPermissionMode,
      setModel,
      resumePane
    }
  })
)
