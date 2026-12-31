import { Uuid } from '@dia/plugin'
import { atomRegistry, callHostWhenServed } from '@dia/renderer-plugin'
import { ResumeParkedRun } from '@dia-plugin/dia-runs/calls'
import { Effect, Option, Result, Schema } from 'effect'
import type { Rpc } from 'effect/rpc'
import {
  ArchiveTab,
  ClearProjectsFolder,
  CreateTab,
  DeleteTab,
  DeleteUnreadableRow,
  GetProjectsFolder,
  ImportSessions,
  ListImportableSessions,
  MoveProject,
  RegisterProject,
  RemoveProject,
  RenameTab,
  ResolveImportConflict,
  SelectTab,
  SetModel,
  SetPermissionMode,
  SetProjectsFolder,
  SetThinkingLevel,
  UnarchiveTab
} from './calls'
import {
  emptyDraft,
  ProjectTarget,
  sameTarget,
  type ThreadTarget,
  withDraft,
  withoutDraft
} from './drafts'
import {
  PROJECT_REGISTERED_EVENT,
  type ProjectRegistered,
  type WorkspaceActions,
  type WorkspaceUi
} from './ui'
import { openNewThreadForm, type PageKey } from './view'
import {
  type PaneId,
  type Project,
  ProjectId,
  type RegisterProjectRefusal,
  RemovalProgress,
  type TabNotFoundError,
  tabOf,
  userProjects,
  type Workspace
} from './workspace'
import type { WorkspaceAtoms } from './workspace-atoms'

const decodeRemovalProgress = Schema.decodeUnknownSync(Schema.toCodecJson(RemovalProgress))

const CREATE_TAB_UNANSWERED = "The workspace plugin did not start the thread. See dia's log."

const log = (message: string, annotations: Record<string, unknown>): void =>
  Effect.runSync(Effect.logDebug(message, annotations))

const sameKey = (a: PageKey, b: PageKey): boolean => a.plugin === b.plugin && a.id === b.id

/**
 * Sends a command to the workspace `plugin`, waiting for it while it is not serving, without
 * waiting for the answer; a failure is logged.
 */
export const sendCommand = <R extends Rpc.AnyWithProps>(
  plugin: string,
  rpc: R,
  payload: Rpc.PayloadConstructor<R>
): void => {
  Effect.runFork(
    callHostWhenServed(plugin, rpc, payload).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning('A workspace command failed', { command: rpc._tag, cause })
      )
    )
  )
}

/**
 * Creates the actions of the workspace over `atoms`, sending each request to the `host` entry of
 * `plugin`. Call once per load of the plugin.
 */
const makeWorkspaceActions = (plugin: string, atoms: WorkspaceAtoms): WorkspaceActions => {
  const createTabFailedListeners = new Set<
    (failed: { readonly paneId: string; readonly reason: string }) => void
  >()

  const command = <R extends Rpc.AnyWithProps>(rpc: R, payload: Rpc.PayloadConstructor<R>) =>
    sendCommand(plugin, rpc, payload)

  const visibleTab = (): PaneId | null => atomRegistry.get(atoms.workspace)?.visibleTab ?? null

  const tabHiddenByPage = (): PaneId | null =>
    Option.match(atomRegistry.get(atoms.openPage), {
      onNone: visibleTab,
      onSome: (page) => page.shownBefore
    })

  const shownBeforeOpening = (): PaneId | null =>
    Option.match(atomRegistry.get(atoms.newThreadForm), {
      onNone: tabHiddenByPage,
      onSome: (form) => form.shownBefore
    })

  const selectTab = (paneId: PaneId): void => {
    log('Selecting a tab', { paneId })
    atomRegistry.set(atoms.newThreadForm, Option.none())
    atomRegistry.set(atoms.openPage, Option.none())
    command(SelectTab, { paneId })
  }

  const openDraft = (draftId: Uuid): void => {
    log('Opening the new-thread page', { draftId })
    const form = openNewThreadForm(
      atomRegistry.get(atoms.newThreadForm),
      draftId,
      tabHiddenByPage()
    )
    atomRegistry.set(atoms.openPage, Option.none())
    atomRegistry.set(atoms.newThreadForm, Option.some(form))
    command(SelectTab, { paneId: null })
  }

  const projectTarget = (project: Project | undefined): ThreadTarget | null =>
    project === undefined ? null : ProjectTarget.make({ projectId: project.projectId })

  const projectOfVisibleTab = (workspace: Workspace): ThreadTarget | null => {
    if (workspace.visibleTab === null) return null
    const found = tabOf(workspace, workspace.visibleTab)
    if (Result.isFailure<unknown, TabNotFoundError>(found)) return null
    if (found.success.project.owner !== undefined) return null
    return projectTarget(found.success.project)
  }

  const firstProject = (workspace: Workspace): ThreadTarget | null =>
    projectTarget(userProjects(workspace)[0]?.project)

  const isRegistered = (target: ThreadTarget, workspace: Workspace): boolean =>
    target._tag !== 'ProjectTarget' ||
    userProjects(workspace).some((entry) => entry.project.projectId === target.projectId)

  const defaultThreadTarget = (): ThreadTarget | null => {
    const workspace = atomRegistry.get(atoms.workspace)
    if (workspace === undefined) return atomRegistry.get(atoms.lastTarget)
    const last = atomRegistry.get(atoms.lastTarget)
    const registeredLast = last !== null && isRegistered(last, workspace) ? last : null
    return projectOfVisibleTab(workspace) ?? registeredLast ?? firstProject(workspace)
  }

  const closeNewThreadPage = (draftId: Uuid): void => {
    const form = atomRegistry.get(atoms.newThreadForm)
    if (Option.isNone(form) || form.value.draftId !== draftId) return
    atomRegistry.set(atoms.newThreadForm, Option.none())
    if (form.value.shownBefore !== null) command(SelectTab, { paneId: form.value.shownBefore })
  }

  const reasonOfTabRefusal = (
    rpc: typeof ArchiveTab | typeof DeleteTab,
    paneId: PaneId
  ): Promise<string | null> =>
    Effect.runPromise(
      callHostWhenServed(plugin, rpc, { paneId }).pipe(
        Effect.as<string | null>(null),
        Effect.catchTag('WorktreeNotRemovedError', (refused) => Effect.succeed(refused.reason))
      )
    )

  return {
    selectTab,
    openDraft,
    defaultThreadTarget,
    newThread: (target) => {
      const resolved = target ?? defaultThreadTarget()
      const drafts = atomRegistry.get(atoms.drafts)
      const reusable = drafts.find(
        (draft) => draft.text === '' && sameTarget(draft.target, resolved)
      )
      // @effect-diagnostics-next-line cryptoRandomUUID:off -- a React action outside any Effect; the id only has to be unique.
      const draft = reusable ?? emptyDraft(Uuid.make(crypto.randomUUID()), resolved)
      if (reusable === undefined) atomRegistry.set(atoms.drafts, withDraft(drafts, draft))
      log('Starting a new thread', {
        draftId: draft.draftId,
        target: resolved,
        reused: reusable !== undefined
      })
      openDraft(draft.draftId)
    },
    saveDraft: (draft) => {
      atomRegistry.set(atoms.drafts, withDraft(atomRegistry.get(atoms.drafts), draft))
    },
    discardDraft: (draftId) => {
      log('Discarding a draft', { draftId })
      atomRegistry.set(atoms.drafts, withoutDraft(atomRegistry.get(atoms.drafts), draftId))
      closeNewThreadPage(draftId)
    },
    completeDraft: (draftId, target) => {
      log('Sent a draft', { draftId, target })
      atomRegistry.set(atoms.drafts, withoutDraft(atomRegistry.get(atoms.drafts), draftId))
      atomRegistry.set(atoms.lastTarget, target)
    },
    openPage: (key) => {
      log('Opening a page', { plugin: key.plugin, id: key.id, target: key.target })
      const shownBefore = shownBeforeOpening()
      atomRegistry.set(atoms.newThreadForm, Option.none())
      atomRegistry.set(atoms.openPage, Option.some({ key, shownBefore }))
      command(SelectTab, { paneId: null })
    },
    closePage: (key) => {
      const open = atomRegistry.get(atoms.openPage)
      if (Option.isNone(open) || !sameKey(open.value.key, key)) return
      log('Closing a page', { plugin: key.plugin, id: key.id })
      atomRegistry.set(atoms.openPage, Option.none())
      if (open.value.shownBefore !== null) command(SelectTab, { paneId: open.value.shownBefore })
    },
    setProjectsFolder: (folder) => {
      log('Storing the projects folder', { folder })
      atomRegistry.set(atoms.chosenProjectsFolder, Option.some(folder))
      if (folder === null) command(ClearProjectsFolder, {})
      else command(SetProjectsFolder, { folder })
    },
    registerProject: () =>
      Effect.runPromise(
        callHostWhenServed(plugin, GetProjectsFolder, {}).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('Could not read the projects folder', { cause }).pipe(Effect.as(null))
          )
        )
      )
        .then((projectsFolder) => {
          log('Opening the Add project picker', { projectsFolder })
          return window.dia.pickDirectory(projectsFolder)
        })
        .then((directory) => {
          if (directory === null) return undefined
          log('Registering a project', { directory })
          // @effect-diagnostics-next-line cryptoRandomUUID:off -- a React action outside any Effect; the id only has to be unique.
          const projectId = ProjectId.make(crypto.randomUUID())
          return Effect.runPromise(
            callHostWhenServed(plugin, RegisterProject, { projectId, directory }).pipe(
              Effect.as<RegisterProjectRefusal | null>(null),
              Effect.catchTag(
                [
                  'ProjectAlreadyRegisteredError',
                  'DirectoryNotFoundError',
                  'StoredProjectUnreadableError'
                ],
                (refusal) => Effect.succeed<RegisterProjectRefusal>(refusal)
              )
            )
          ).then((refusal) => {
            if (refusal === null) {
              window.dispatchEvent(
                new CustomEvent<ProjectRegistered>(PROJECT_REGISTERED_EVENT, {
                  detail: { projectId, directory }
                })
              )
            }
            return refusal
          })
        }),
    listImportableSessions: (projectId) => {
      log('Listing importable sessions', { projectId })
      return Effect.runPromise(
        callHostWhenServed(plugin, ListImportableSessions, { projectId }).pipe(
          Effect.catchTag('ProjectNotFoundError', () => Effect.succeed(null))
        )
      )
    },
    importSessions: (projectId, sessionIds) => {
      log('Importing sessions', { projectId, count: sessionIds.length })
      return Effect.runPromise(
        callHostWhenServed(plugin, ImportSessions, { projectId, sessionIds }).pipe(
          Effect.catchTag('ProjectNotFoundError', () => Effect.succeed(null))
        )
      )
    },
    moveProject: (projectId, toIndex) => {
      log('Moving a project', { projectId, toIndex })
      command(MoveProject, { projectId, toIndex })
    },
    renameTab: (paneId, name) => {
      log('Renaming a tab', { paneId, name })
      command(RenameTab, { paneId, name })
    },
    archiveTab: (paneId) => {
      log('Archiving a tab', { paneId })
      return reasonOfTabRefusal(ArchiveTab, paneId)
    },
    deleteTab: (paneId) => {
      log('Deleting a tab', { paneId })
      return reasonOfTabRefusal(DeleteTab, paneId)
    },
    unarchiveTab: (paneId) => {
      log('Unarchiving a tab', { paneId })
      return Effect.runPromise(
        callHostWhenServed(plugin, UnarchiveTab, { paneId }).pipe(
          Effect.as<string | null>(null),
          Effect.catchTag('WorktreeNotRestoredError', (refused) => Effect.succeed(refused.reason))
        )
      )
    },
    resumeParkedAgent: (paneId) => {
      log('Resuming a parked agent', { paneId })
      Effect.runFork(
        callHostWhenServed('dia-runs', ResumeParkedRun, { runId: paneId }).pipe(
          Effect.catchCause((cause) => Effect.logWarning('Command ResumeParkedRun failed', cause))
        )
      )
    },
    removeProject: (projectId, force, onProgress) => {
      log('Removing a project', { projectId, force })
      return Effect.runPromise(
        Effect.gen(function* () {
          const end = yield* Effect.promise(() =>
            window.dia.plugins.stream(
              plugin,
              RemoveProject._tag,
              { projectId, force },
              (progress) => onProgress(decodeRemovalProgress(progress))
            )
          )
          if (end._tag === 'PluginSubscriptionDone') return
          if (end.error._tag !== 'PluginCallFailed') return yield* Effect.die(end.error)
          yield* Effect.logInfo('The project to remove was already gone', { projectId })
        })
      )
    },
    createTab: (request) => {
      const reportFailure = (reason: string) =>
        Effect.sync(() => {
          for (const listener of createTabFailedListeners) {
            listener({ paneId: request.paneId, reason })
          }
        })
      Effect.runFork(
        callHostWhenServed(plugin, CreateTab, request).pipe(
          Effect.catchTag('CreateTabFailed', (refused) => reportFailure(refused.reason)),
          Effect.catchCause((cause) =>
            Effect.logWarning('A workspace command failed', {
              command: CreateTab._tag,
              cause
            }).pipe(Effect.andThen(reportFailure(CREATE_TAB_UNANSWERED)))
          )
        )
      )
    },
    onCreateTabFailed: (listener) => {
      createTabFailedListeners.add(listener)
      return () => createTabFailedListeners.delete(listener)
    },
    setThinkingLevel: (paneId, level) => command(SetThinkingLevel, { paneId, level }),
    setPermissionMode: (paneId, mode) => command(SetPermissionMode, { paneId, mode }),
    setModel: (paneId, model) => command(SetModel, { paneId, model }),
    deleteUnreadableRow: (row) =>
      Effect.runPromise(
        callHostWhenServed(plugin, DeleteUnreadableRow, row).pipe(
          Effect.as<string | null>(null),
          Effect.catchTag('WorkspaceProblemError', (refused) => Effect.succeed(refused.reason))
        )
      ),
    resolveImportConflict: (agentId, resolution) =>
      Effect.runPromise(
        callHostWhenServed(plugin, ResolveImportConflict, { agentId, resolution }).pipe(
          Effect.as<string | null>(null),
          Effect.catchTag('WorkspaceProblemError', (refused) => Effect.succeed(refused.reason))
        )
      )
  }
}

/** The `WorkspaceUi` over `atoms` whose actions call plugin `plugin`'s Host entry. */
export const workspaceUiOf = (plugin: string, atoms: WorkspaceAtoms): WorkspaceUi => ({
  workspace: atoms.workspace,
  view: atoms.view,
  drafts: atoms.drafts,
  problems: atoms.problems,
  saveProblem: atoms.saveProblem,
  projectsFolder: atoms.projectsFolder,
  actions: makeWorkspaceActions(plugin, atoms)
})
