import {
  type PluginServices,
  ServiceKey,
  type Uuid,
  type WhenProvidedRefusedError
} from '@dia/plugin'
import type { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import { Effect, Predicate, type Scope } from 'effect'
import type { NonEmptyReadonlyArray } from 'effect/Array'
import type { Atom } from 'effect/reactivity'
import type { Draft, ThreadTarget } from './drafts'
import type { PageKey, View } from './view'
import type {
  AgentName,
  CreateTabRequest,
  ImportableSession,
  ImportResolution,
  PaneConfig,
  PaneId,
  ProjectId,
  RegisterProjectRefusal,
  RemovalProgress,
  UnreadableRow,
  Workspace,
  WorkspaceProblem
} from './workspace'

export * from './drafts'
export * from './view'

/**
 * What a renderer plugin can ask of the workspace. Each request goes to the Host, which answers
 * through the atoms of {@link WorkspaceUi}. An asynchronous request rejects when the connection to
 * the Host is lost.
 */
export interface WorkspaceActions {
  /** Shows tab `paneId` in the content area, closing the new-thread page or page if one is open. */
  readonly selectTab: (paneId: PaneId) => void
  /**
   * Opens the new-thread page for `target`, or for `defaultThreadTarget` when `target` is absent.
   * Reuses that target's saved draft that has no text, and otherwise saves a new empty draft.
   */
  readonly newThread: (target?: ThreadTarget) => void
  /** Shows the new-thread page for draft `draftId` in the content area, closing any open page. */
  readonly openDraft: (draftId: Uuid) => void
  /** Saves `draft`, replacing the saved draft with its id. */
  readonly saveDraft: (draft: Draft) => void
  /**
   * Deletes draft `draftId`. When its new-thread page is open, closes it and shows the tab that was
   * visible when it opened.
   */
  readonly discardDraft: (draftId: Uuid) => void
  /**
   * Records that draft `draftId` was sent as a thread in `target`: deletes the draft and makes
   * `target` the one `defaultThreadTarget` falls back to. Leaves the content area as it is.
   */
  readonly completeDraft: (draftId: Uuid, target: ThreadTarget) => void
  /**
   * The target a new thread starts in when the user names none: the project of the visible tab,
   * else the target of the last thread sent while its project is still registered, else the first
   * project, else null.
   */
  readonly defaultThreadTarget: () => ThreadTarget | null
  /**
   * Shows the page `key` names in the content area, passing it `key.target`, and closes the
   * new-thread page if it is open. No tab is visible while the page shows; selecting a tab closes it.
   */
  readonly openPage: (key: PageKey) => void
  /**
   * Closes the page `key` names if it is the open page, and shows the tab that was visible when it
   * opened. Does nothing when another page, or no page, is open.
   */
  readonly closePage: (key: PageKey) => void
  /** Stores `folder` as the folder the Add project picker opens in, or removes it when `null`. */
  readonly setProjectsFolder: (folder: string | null) => void
  /**
   * Opens the directory picker in the projects folder, when one is set, and registers the chosen
   * directory as a project. Resolves `undefined` when the user cancels the picker, `null` once the
   * project is registered, or the refusal when the Host refused the directory. A registration
   * dispatches {@link PROJECT_REGISTERED_EVENT} before it resolves.
   */
  readonly registerProject: () => Promise<RegisterProjectRefusal | null | undefined>
  /**
   * The conversations the agent adapters hold for project `projectId`'s directory that no thread
   * holds, newest first. Resolves `null` when the project is unknown or being removed.
   */
  readonly listImportableSessions: (
    projectId: ProjectId
  ) => Promise<ReadonlyArray<ImportableSession> | null>
  /**
   * Imports each of `sessionIds` that is still importable as a thread of project `projectId` that
   * has not started, and resolves how many threads were added. Resolves `null` when the project is
   * unknown or being removed.
   */
  readonly importSessions: (
    projectId: ProjectId,
    sessionIds: NonEmptyReadonlyArray<SessionId>
  ) => Promise<number | null>
  /** Moves project `projectId` to position `toIndex` in the project order. */
  readonly moveProject: (projectId: ProjectId, toIndex: number) => void
  /** Renames tab `paneId` to `name`. */
  readonly renameTab: (paneId: PaneId, name: AgentName) => void
  /**
   * Archives tab `paneId`: stops its agent and removes its worktree; its branch and transcripts
   * stay, and the tab moves to its project's archived list. Resolves `null` once archived, or the
   * reason the worktree could not be removed, in which case the tab is left as it was.
   */
  readonly archiveTab: (paneId: PaneId) => Promise<string | null>
  /**
   * Deletes tab `paneId`: stops its agent, removes its worktree and dia's records of it; its branch
   * and transcripts stay. Resolves as `archiveTab` does.
   */
  readonly deleteTab: (paneId: PaneId) => Promise<string | null>
  /**
   * Unarchives tab `paneId`: restores its worktree from its kept branch and moves it out of its
   * project's archived list; starts no session. Resolves `null` once unarchived, or the reason its
   * working directory could not be restored, in which case the tab stays archived.
   */
  readonly unarchiveTab: (paneId: PaneId) => Promise<string | null>
  /** Resumes the parked agent in tab `paneId`; does nothing when it is not parked. */
  readonly resumeParkedAgent: (paneId: PaneId) => void
  /**
   * Removes project `projectId`: closes its agents and, unless `force`, deletes their worktrees and
   * transcripts. `onProgress` receives each step. Resolves once the project is gone; rejects when
   * the connection to the Host drops or the workspace is not being served. It is never sent twice.
   */
  readonly removeProject: (
    projectId: ProjectId,
    force: boolean,
    onProgress: (progress: RemovalProgress) => void
  ) => Promise<void>
  /**
   * Starts an agent as a new tab of a project and shows it. When the Host cannot start it, the
   * listeners of `onCreateTabFailed` receive the request's `paneId`.
   */
  readonly createTab: (request: CreateTabRequest) => void
  /** Calls `listener` when `createTab` could not start a tab. Returns what stops the calls. */
  readonly onCreateTabFailed: (
    listener: (failed: { readonly paneId: string; readonly reason: string }) => void
  ) => () => void
  /** Stores tab `paneId`'s thinking level and applies it from the next turn. */
  readonly setThinkingLevel: (paneId: PaneId, level: PaneConfig['thinkingLevel']) => void
  /** Stores tab `paneId`'s permission mode and applies it at once. */
  readonly setPermissionMode: (paneId: PaneId, mode: PaneConfig['permissionMode']) => void
  /** Stores tab `paneId`'s model and makes its next turn use it. */
  readonly setModel: (paneId: PaneId, model: string) => void
  /** Deletes a stored row that could not be loaded. Resolves `null`, or why it was not deleted. */
  readonly deleteUnreadableRow: (row: UnreadableRow) => Promise<string | null>
  /**
   * Imports or discards a tab the `workspace.json` import skipped, for good. Resolves `null`, or
   * why it was not resolved.
   */
  readonly resolveImportConflict: (
    agentId: string,
    resolution: ImportResolution
  ) => Promise<string | null>
}

/** The workspace, as `dia-workspace` provides it to other renderer plugins. */
export interface WorkspaceUi {
  /** Projects in order, their tabs and the visible tab; `undefined` until it first loads. */
  readonly workspace: Atom.Atom<Workspace | undefined>
  /** What the content area shows; `undefined` until the workspace loads. */
  readonly view: Atom.Atom<View | undefined>
  /** Every saved draft, oldest first, kept across restarts. */
  readonly drafts: Atom.Atom<ReadonlyArray<Draft>>
  /** Every open workspace problem. */
  readonly problems: Atom.Atom<ReadonlyArray<WorkspaceProblem>>
  /** What the last save left out, as text to show the user, or `null` when it saved everything. */
  readonly saveProblem: Atom.Atom<string | null>
  /**
   * The folder the Add project picker opens in, or `null` when none is set or it has not loaded.
   * Change it with `actions.setProjectsFolder`.
   */
  readonly projectsFolder: Atom.Atom<string | null>
  readonly actions: WorkspaceActions
}

const isWorkspaceUi = (value: unknown): value is WorkspaceUi =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, 'workspace') &&
  Predicate.hasProperty(value, 'actions')

/**
 * The service key `dia-workspace` provides {@link WorkspaceUi} under in the renderer. In a
 * component, read an atom with `useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)`,
 * and pass `useProvided(WorkspaceUiKey)` to {@link workspaceActionsOrAbsent} to act; outside one,
 * use {@link followWorkspaceActions}. It is absent while `dia-workspace` is not loaded.
 */
export const WorkspaceUiKey = ServiceKey.make<'workspaceUi', WorkspaceUi>(
  'workspaceUi',
  isWorkspaceUi
)

/** The drafts to read while no plugin provides {@link WorkspaceUiKey}. */
export const NO_DRAFTS: ReadonlyArray<Draft> = []

const ignored = (message: string): void => Effect.runSync(Effect.logDebug(message))

const unavailable = (request: string): Promise<never> => {
  ignored(`${request} failed because the workspace is not provided`)
  return Promise.reject(new Error('dia-workspace is not loaded'))
}

const ABSENT: WorkspaceActions = {
  selectTab: () => ignored('No tab can be selected while the workspace is not provided'),
  newThread: () => ignored('No thread can be started while the workspace is not provided'),
  openDraft: () => ignored('No draft can be opened while the workspace is not provided'),
  saveDraft: () => ignored('No draft can be saved while the workspace is not provided'),
  discardDraft: () => ignored('No draft can be discarded while the workspace is not provided'),
  completeDraft: () => ignored('No draft can be completed while the workspace is not provided'),
  defaultThreadTarget: () => null,
  openPage: () => ignored('No page can open while the workspace is not provided'),
  closePage: () => ignored('No page can close while the workspace is not provided'),
  setProjectsFolder: () => ignored('No folder can be stored while the workspace is not provided'),
  registerProject: () => Promise.resolve(undefined),
  listImportableSessions: () => Promise.resolve(null),
  importSessions: () => Promise.resolve(null),
  moveProject: () => ignored('No project can be moved while the workspace is not provided'),
  renameTab: () => ignored('No tab can be renamed while the workspace is not provided'),
  archiveTab: () => unavailable('Archiving a tab'),
  deleteTab: () => unavailable('Deleting a tab'),
  unarchiveTab: () => unavailable('Unarchiving a tab'),
  resumeParkedAgent: () => ignored('No agent can resume while the workspace is not provided'),
  removeProject: () => unavailable('Removing a project'),
  createTab: () => ignored('No tab can be created while the workspace is not provided'),
  onCreateTabFailed: () => () => {},
  setThinkingLevel: () => ignored('No level can be set while the workspace is not provided'),
  setPermissionMode: () => ignored('No mode can be set while the workspace is not provided'),
  setModel: () => ignored('No model can be set while the workspace is not provided'),
  deleteUnreadableRow: () => unavailable('Deleting a stored row'),
  resolveImportConflict: () => unavailable('Resolving an import conflict')
}

/**
 * `service`'s actions, or while it is `undefined` a {@link WorkspaceActions} that changes nothing:
 * each request logs at debug level, and one that would report success rejects. Call it on the value
 * of `useProvided(WorkspaceUiKey)`.
 */
export const workspaceActionsOrAbsent = (service: WorkspaceUi | undefined): WorkspaceActions =>
  service?.actions ?? ABSENT

/**
 * Reads the actions from code outside a component. Each read gives those of the service provided at
 * that moment, as {@link workspaceActionsOrAbsent} does. Run it in a plugin's setup, or inside a
 * `whenProvided` setup.
 */
export const followWorkspaceActions = (
  ctx: Pick<PluginServices, 'whenProvided'>
): Effect.Effect<() => WorkspaceActions, WhenProvidedRefusedError, Scope.Scope> =>
  Effect.gen(function* () {
    let provided: WorkspaceUi | undefined
    yield* ctx.whenProvided([WorkspaceUiKey], (services) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          provided = services.workspaceUi
        }),
        () =>
          Effect.sync(() => {
            provided = undefined
          })
      )
    )
    return () => workspaceActionsOrAbsent(provided)
  })

/**
 * The window event `registerProject` dispatches once the Host registered a project; its `detail` is
 * the {@link ProjectRegistered} project.
 */
export const PROJECT_REGISTERED_EVENT = 'dia:project-registered'

/** The `detail` of a {@link PROJECT_REGISTERED_EVENT}: the registered project's id and directory. */
export interface ProjectRegistered {
  readonly projectId: ProjectId
  readonly directory: string
}

/** The sentence to show the user for each way the Host refuses a directory in `registerProject`. */
export const REGISTER_PROJECT_REFUSAL_TEXT: Record<RegisterProjectRefusal['_tag'], string> = {
  ProjectAlreadyRegisteredError: 'dia already has a project for that directory.',
  DirectoryNotFoundError: 'That directory no longer exists.',
  StoredProjectUnreadableError:
    'A stored project for that directory could not be loaded. Resolve it under workspace problems first.'
}
