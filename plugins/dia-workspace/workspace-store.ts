import type { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import type { WorktreeInfo } from '@dia-plugin/dia-worktrees/worktrees'
import { Clock, Context, Data, Effect, Layer, Option, Ref, Result, Schema } from 'effect'
import { SqlClient } from 'effect/sql'
import {
  type ImportResolution,
  Project,
  type ProjectEntry,
  Tab,
  UnreadableAgent,
  UnreadableProject,
  type UnreadableRow,
  type Workspace
} from './workspace'
import { markImported, readLegacyWorkspace } from './workspace-import'

/** The plugin database could not be read, or an imported workspace could not be written to it. Carries the `SqlError`. */
export class WorkspaceLoadError extends Data.TaggedError('WorkspaceLoadError')<{
  readonly cause: unknown
}> {}

/** `save` could not write the workspace; nothing was applied. Carries the cause. */
export class WorkspaceWriteError extends Data.TaggedError('WorkspaceWriteError')<{
  readonly cause: unknown
}> {}

/**
 * Who holds each stored session id and worktree path: the name of the stored agent, including
 * agents `load` left out. `save` does not write one of these values for any other agent.
 */
export interface Holders {
  readonly sessions: ReadonlyMap<string, string>
  readonly worktrees: ReadonlyMap<string, string>
}

/** A value `save` left out of the tab named `tab`, because the agent named `heldBy` holds it. */
export interface SaveOmission {
  readonly tab: string
  readonly value: 'session' | 'worktree'
  readonly heldBy: string
}

/** Service tag for the Host's persisted workspace. Provide it with {@link makeWorkspaceStoreLive}. */
export class WorkspaceStore extends Context.Service<
  WorkspaceStore,
  {
    /**
     * The saved workspace, or `None` when no workspace has been saved. Reads only. A stored project
     * or agent that does not decode is left out and logged, and stays stored untouched. Fails with
     * {@link WorkspaceLoadError} only when the plugin database cannot be read.
     */
    readonly load: Effect.Effect<Option.Option<Workspace>, WorkspaceLoadError>
    /**
     * Makes the stored workspace equal `workspace`, in one transaction. Unchanged projects and tabs
     * keep their rows, and a row is deleted only when its project or tab is gone from `workspace`,
     * so rows in other tables that reference an agent survive. Rows `load` left out are never
     * deleted or changed, except by the cascade when their project is removed. A tab whose
     * `sessionId` changed keeps its previous session as a superseded session. A session id or
     * worktree path another agent holds is not written for the later tab, which is otherwise
     * saved; the agent already stored with it keeps it. Returns one {@link SaveOmission} per value
     * left out. Fails with {@link WorkspaceWriteError} when the write fails; nothing is applied
     * then.
     */
    readonly save: (
      workspace: Workspace
    ) => Effect.Effect<ReadonlyArray<SaveOmission>, WorkspaceWriteError>
    /**
     * Every session id stored for any agent, current or superseded, including agents `load` left
     * out. `save` does not write one of these ids for any agent but its holder. Reads only.
     * Fails with {@link WorkspaceLoadError} when the plugin database cannot be read.
     */
    readonly sessionIds: Effect.Effect<ReadonlySet<SessionId>, WorkspaceLoadError>
    /**
     * Every stored project's `directoryKey`, including projects `load` left out. A project given
     * one of these keys under another project id makes `save` fail. Reads only. Fails with
     * {@link WorkspaceLoadError} when the plugin database cannot be read.
     */
    readonly directoryKeys: Effect.Effect<ReadonlySet<string>, WorkspaceLoadError>
    /**
     * Every stored project and agent `load` leaves out, with its decode issue as the reason. An
     * agent of a left-out project is not listed; its project counts it. Empty when no workspace
     * is stored. Reads only. Fails with {@link WorkspaceLoadError} when the plugin database cannot be read.
     */
    readonly unreadable: Effect.Effect<
      ReadonlyArray<UnreadableProject | UnreadableAgent>,
      WorkspaceLoadError
    >
    /**
     * Deletes a stored row `load` left out, with every row that cascades from it: a project's
     * agents, an agent's worktree and session records. A row `load` returned or `save` wrote, and a
     * missing row, are left alone. Fails with {@link WorkspaceWriteError} when the delete fails.
     */
    readonly deleteUnreadable: (row: UnreadableRow) => Effect.Effect<void, WorkspaceWriteError>
    /**
     * The stored {@link Holders} of session ids and worktree paths. Reads only. Fails with
     * {@link WorkspaceLoadError} when the plugin database cannot be read.
     */
    readonly holders: Effect.Effect<Holders, WorkspaceLoadError>
    /**
     * The pane ids of every skipped import tab the user imported or discarded. Reads only. Fails
     * with {@link WorkspaceLoadError} when the plugin database cannot be read.
     */
    readonly resolvedImports: Effect.Effect<ReadonlySet<string>, WorkspaceLoadError>
    /**
     * Records that the user resolved the skipped import tab `agentId`, so it is never offered
     * again. Recording an id twice keeps the first record. Fails with {@link WorkspaceWriteError}
     * when the write fails.
     */
    readonly recordImportResolution: (
      agentId: string,
      resolution: ImportResolution
    ) => Effect.Effect<void, WorkspaceWriteError>
  }
>()('WorkspaceStore') {}

interface ProjectRow {
  readonly project_id: string
  readonly directory: string
  readonly directory_key: string
  readonly display_name: string
  readonly is_git_repo: number
  readonly owner: string | null
}

interface AgentRow {
  readonly agent_id: string
  readonly project_id: string
  readonly name: string
  readonly archived: number
  readonly cwd: string
  readonly model: string
  readonly backend: string
  readonly thinking_level: string
  readonly permission_mode: string
  readonly worktree_path: string | null
  readonly worktree_branch: string | null
  readonly worktree_source_repo: string | null
  readonly session_id: string | null
  readonly owner: string | null
}

const decodeProject = Schema.decodeUnknownResult(Project, { reportInput: true })
const decodeTab = Schema.decodeUnknownResult(Tab, { reportInput: true })

const projectFromRow = (row: ProjectRow) =>
  decodeProject({
    projectId: row.project_id,
    directory: row.directory,
    directoryKey: row.directory_key,
    displayName: row.display_name,
    isGitRepo: row.is_git_repo === 1,
    ...(row.owner === null ? {} : { owner: row.owner })
  })

const tabFromRow = (row: AgentRow) =>
  decodeTab({
    name: row.name,
    archived: row.archived === 1,
    config: {
      paneId: row.agent_id,
      cwd: row.cwd,
      model: row.model,
      backend: row.backend,
      thinkingLevel: row.thinking_level,
      permissionMode: row.permission_mode,
      ...(row.worktree_path === null
        ? {}
        : {
            worktree: {
              path: row.worktree_path,
              branch: row.worktree_branch,
              sourceRepo: row.worktree_source_repo
            }
          })
    },
    ...(row.session_id === null ? {} : { sessionId: row.session_id }),
    ...(row.owner === null ? {} : { owner: row.owner })
  })

const tabsOf = (workspace: Workspace) => workspace.projects.flatMap((entry) => entry.tabs)

interface KnownIds {
  readonly projects: ReadonlySet<string>
  readonly agents: ReadonlySet<string>
}

const idsOf = (workspace: Workspace): KnownIds => ({
  projects: new Set(workspace.projects.map((entry) => entry.project.projectId)),
  agents: new Set(tabsOf(workspace).map((tab) => tab.config.paneId))
})

const makeStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const knownRef = yield* Ref.make<KnownIds>({ projects: new Set(), agents: new Set() })

  const readRows = Effect.gen(function* () {
    const state = yield* sql<{
      readonly visible_agent: string | null
    }>`SELECT visible_agent FROM workspace_state WHERE id = 1`
    if (state.length === 0) return Option.none()
    const projects = yield* sql<ProjectRow>`
      SELECT project_id, directory, directory_key, display_name, is_git_repo, owner
      FROM projects ORDER BY position`
    const agents = yield* sql<AgentRow>`
      SELECT a.agent_id, a.project_id, a.name, a.archived_at IS NOT NULL AS archived, a.cwd, a.model, a.backend, a.thinking_level,
             a.permission_mode, w.path AS worktree_path, w.branch AS worktree_branch,
             w.source_repo AS worktree_source_repo, s.session_id, a.owner
      FROM agents a
      LEFT JOIN agent_worktrees w ON w.agent_id = a.agent_id
      LEFT JOIN agent_sessions s ON s.agent_id = a.agent_id AND s.superseded_at IS NULL
      ORDER BY a.position`
    return Option.some({ visibleAgent: state[0].visible_agent, projects, agents })
  })

  const assemble = (rows: {
    readonly visibleAgent: string | null
    readonly projects: ReadonlyArray<ProjectRow>
    readonly agents: ReadonlyArray<AgentRow>
  }) => {
    const entries: Array<ProjectEntry> = []
    const unreadable: Array<UnreadableProject | UnreadableAgent> = []
    for (const row of rows.projects) {
      const agentRows = rows.agents.filter((agent) => agent.project_id === row.project_id)
      const project = projectFromRow(row)
      if (Result.isFailure(project)) {
        unreadable.push(
          UnreadableProject.make({
            projectId: row.project_id,
            name: row.display_name,
            agents: agentRows.length,
            reason: project.failure.message
          })
        )
        continue
      }
      const tabs: Array<Tab> = []
      for (const agentRow of agentRows) {
        const tab = tabFromRow(agentRow)
        if (Result.isFailure(tab)) {
          unreadable.push(
            UnreadableAgent.make({
              agentId: agentRow.agent_id,
              name: agentRow.name,
              project: project.success.displayName,
              reason: tab.failure.message
            })
          )
          continue
        }
        tabs.push(tab.success)
      }
      entries.push({ project: project.success, tabs })
    }
    const visible = entries
      .flatMap((entry) => entry.tabs)
      .find((tab) => tab.config.paneId === rows.visibleAgent)
    const workspace: Workspace = {
      projects: entries,
      visibleTab: visible === undefined ? null : visible.config.paneId
    }
    return { workspace, unreadable }
  }

  const load = Effect.gen(function* () {
    const rows = yield* readRows
    if (Option.isNone(rows)) {
      yield* Effect.logInfo('No stored workspace')
      return Option.none<Workspace>()
    }
    const { workspace, unreadable } = assemble(rows.value)
    for (const problem of unreadable) {
      yield* Effect.logWarning('Left out a stored row that does not decode', problem)
    }
    yield* Ref.set(knownRef, idsOf(workspace))
    yield* Effect.logInfo('Loaded the stored workspace', {
      projects: workspace.projects.length,
      tabs: tabsOf(workspace).length
    })
    return Option.some(workspace)
  }).pipe(
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.load')
  )

  const deleteGone = Effect.fn('WorkspaceStore.deleteGone')(function* (
    workspace: Workspace,
    known: KnownIds
  ) {
    const present = idsOf(workspace)
    const projects = [...known.projects].filter((id) => !present.projects.has(id))
    const agents = [...known.agents].filter((id) => !present.agents.has(id))
    for (const id of projects) yield* sql`DELETE FROM projects WHERE project_id = ${id}`
    for (const id of agents) yield* sql`DELETE FROM agents WHERE agent_id = ${id}`
    return projects.length + agents.length
  })

  const upsertProjectsAndAgents = Effect.fn('WorkspaceStore.upsertProjectsAndAgents')(function* (
    workspace: Workspace,
    now: number
  ) {
    for (const [position, { project }] of workspace.projects.entries()) {
      yield* sql`INSERT INTO projects ${sql.insert({
        project_id: project.projectId,
        position,
        directory: project.directory,
        directory_key: project.directoryKey,
        display_name: project.displayName,
        is_git_repo: project.isGitRepo ? 1 : 0,
        owner: project.owner ?? null
      })} ON CONFLICT (project_id) DO UPDATE SET
        position = excluded.position, directory = excluded.directory,
        directory_key = excluded.directory_key, display_name = excluded.display_name,
        is_git_repo = excluded.is_git_repo, owner = excluded.owner`
    }
    for (const { project, tabs } of workspace.projects) {
      for (const [position, tab] of tabs.entries()) {
        yield* sql`INSERT INTO agents ${sql.insert({
          agent_id: tab.config.paneId,
          project_id: project.projectId,
          position,
          name: tab.name,
          archived_at: tab.archived ? now : null,
          cwd: tab.config.cwd,
          model: tab.config.model,
          backend: tab.config.backend,
          thinking_level: tab.config.thinkingLevel,
          permission_mode: tab.config.permissionMode,
          owner: tab.owner ?? null
        })} ON CONFLICT (agent_id) DO UPDATE SET
          project_id = excluded.project_id, position = excluded.position, name = excluded.name,
          archived_at = CASE WHEN excluded.archived_at IS NULL THEN NULL
            ELSE COALESCE(agents.archived_at, excluded.archived_at) END, cwd = excluded.cwd, model = excluded.model,
          backend = excluded.backend, thinking_level = excluded.thinking_level, permission_mode = excluded.permission_mode,
          owner = excluded.owner`
      }
    }
  })

  const writeWorktrees = Effect.fn('WorkspaceStore.writeWorktrees')(function* (
    workspace: Workspace
  ) {
    const stored = yield* sql<{
      readonly agent_id: string
      readonly path: string
      readonly name: string
    }>`SELECT w.agent_id, w.path, a.name FROM agent_worktrees w JOIN agents a ON a.agent_id = w.agent_id`
    const withWorktree = new Set(stored.map((row) => row.agent_id))
    const tabs = new Map<string, Tab>(tabsOf(workspace).map((tab) => [tab.config.paneId, tab]))
    const holders = new Map(
      stored
        .filter((row) => {
          const holder = tabs.get(row.agent_id)
          return holder === undefined || holder.config.worktree?.path === row.path
        })
        .map((row) => [row.path, { agentId: row.agent_id, name: row.name }])
    )
    const omissions: Array<SaveOmission> = []
    const writable: Array<{ readonly agentId: string; readonly worktree: WorktreeInfo }> = []
    for (const tab of tabs.values()) {
      const agentId = tab.config.paneId
      const worktree = tab.config.worktree
      const holder = worktree === undefined ? undefined : holders.get(worktree.path)
      const blocked = holder !== undefined && holder.agentId !== agentId
      if (blocked) omissions.push({ tab: tab.name, value: 'worktree', heldBy: holder.name })
      if (worktree !== undefined && !blocked) {
        holders.set(worktree.path, { agentId, name: tab.name })
        writable.push({ agentId, worktree })
        continue
      }
      if (withWorktree.has(agentId)) {
        yield* sql`DELETE FROM agent_worktrees WHERE agent_id = ${agentId}`
      }
    }
    for (const { agentId, worktree } of writable) {
      yield* sql`INSERT INTO agent_worktrees ${sql.insert({
        agent_id: agentId,
        path: worktree.path,
        branch: worktree.branch,
        source_repo: worktree.sourceRepo
      })} ON CONFLICT (agent_id) DO UPDATE SET
        path = excluded.path, branch = excluded.branch, source_repo = excluded.source_repo`
    }
    return omissions
  })

  const writeSessions = Effect.fn('WorkspaceStore.writeSessions')(function* (
    workspace: Workspace,
    now: number
  ) {
    const stored = yield* sql<{
      readonly agent_id: string
      readonly session_id: string
    }>`SELECT agent_id, session_id FROM agent_sessions WHERE superseded_at IS NULL`
    const current = new Map(stored.map((row) => [row.agent_id, row.session_id]))
    const changed = tabsOf(workspace).filter(
      (tab) => current.get(tab.config.paneId) !== tab.sessionId
    )
    const omissions: Array<SaveOmission> = []
    for (const tab of changed) {
      const agentId = tab.config.paneId
      if (tab.sessionId !== undefined) {
        const [holder] = yield* sql<{ readonly name: string }>`
          SELECT a.name FROM agent_sessions s JOIN agents a ON a.agent_id = s.agent_id
          WHERE s.session_id = ${tab.sessionId} AND s.agent_id != ${agentId}`
        if (holder !== undefined) {
          omissions.push({ tab: tab.name, value: 'session', heldBy: holder.name })
          continue
        }
      }
      yield* sql`UPDATE agent_sessions SET superseded_at = ${now}
        WHERE agent_id = ${agentId} AND superseded_at IS NULL`
      if (tab.sessionId === undefined) continue
      yield* sql`INSERT INTO agent_sessions ${sql.insert({
        session_id: tab.sessionId,
        agent_id: agentId,
        started_at: now,
        superseded_at: null
      })} ON CONFLICT (session_id) DO UPDATE SET superseded_at = NULL`
    }
    return { sessionChanges: changed.length - omissions.length, omissions }
  })

  const write = Effect.fn('WorkspaceStore.write')(function* (
    workspace: Workspace,
    known: KnownIds,
    now: number
  ) {
    const deleted = yield* deleteGone(workspace, known)
    yield* upsertProjectsAndAgents(workspace, now)
    const worktreeOmissions = yield* writeWorktrees(workspace)
    const { sessionChanges, omissions } = yield* writeSessions(workspace, now)
    yield* sql`INSERT INTO workspace_state ${sql.insert({
      id: 1,
      visible_agent: workspace.visibleTab
    })} ON CONFLICT (id) DO UPDATE SET visible_agent = excluded.visible_agent`
    return { deleted, sessionChanges, omissions: [...worktreeOmissions, ...omissions] }
  })

  const save = Effect.fn('WorkspaceStore.save')(
    function* (workspace: Workspace) {
      const now = yield* Clock.currentTimeMillis
      const known = yield* Ref.get(knownRef)
      const { omissions, ...counts } = yield* sql.withTransaction(write(workspace, known, now))
      yield* Ref.set(knownRef, idsOf(workspace))
      yield* Effect.logDebug('Saved the workspace', counts)
      return omissions
    },
    Effect.mapError((cause) => new WorkspaceWriteError({ cause }))
  )

  const unreadable = Effect.gen(function* () {
    const rows = yield* readRows
    if (Option.isNone(rows)) return []
    return assemble(rows.value).unreadable
  }).pipe(
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.unreadable')
  )

  const deleteUnreadable = Effect.fn('WorkspaceStore.deleteUnreadable')(
    function* (row: UnreadableRow) {
      const known = yield* Ref.get(knownRef)
      const loaded = row.kind === 'project' ? known.projects : known.agents
      if (loaded.has(row.id)) {
        yield* Effect.logWarning('Refused to delete a stored row the workspace holds', row)
        return
      }
      if (row.kind === 'project') yield* sql`DELETE FROM projects WHERE project_id = ${row.id}`
      else yield* sql`DELETE FROM agents WHERE agent_id = ${row.id}`
      yield* Effect.logInfo('Deleted a stored row that could not be loaded', row)
    },
    Effect.mapError((cause) => new WorkspaceWriteError({ cause }))
  )

  const holders = Effect.gen(function* () {
    const sessions = yield* sql<{
      readonly session_id: string
      readonly name: string
    }>`SELECT s.session_id, a.name FROM agent_sessions s JOIN agents a ON a.agent_id = s.agent_id`
    const worktrees = yield* sql<{
      readonly path: string
      readonly name: string
    }>`SELECT w.path, a.name FROM agent_worktrees w JOIN agents a ON a.agent_id = w.agent_id`
    return {
      sessions: new Map(sessions.map((row) => [row.session_id, row.name])),
      worktrees: new Map(worktrees.map((row) => [row.path, row.name]))
    } satisfies Holders
  }).pipe(
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.holders')
  )

  const resolvedImports = sql<{
    readonly agent_id: string
  }>`SELECT agent_id FROM import_resolutions`.pipe(
    Effect.map((rows): ReadonlySet<string> => new Set(rows.map((row) => row.agent_id))),
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.resolvedImports')
  )

  const recordImportResolution = Effect.fn('WorkspaceStore.recordImportResolution')(
    function* (agentId: string, resolution: ImportResolution) {
      const now = yield* Clock.currentTimeMillis
      yield* sql`INSERT INTO import_resolutions ${sql.insert({
        agent_id: agentId,
        resolution: resolution === 'import' ? 'imported' : 'discarded',
        resolved_at: now
      })} ON CONFLICT (agent_id) DO NOTHING`
    },
    Effect.mapError((cause) => new WorkspaceWriteError({ cause }))
  )

  const hasWorkspace = Effect.map(
    sql`SELECT 1 FROM workspace_state WHERE id = 1`,
    (rows) => rows.length > 0
  )

  const sessionIds = sql<{
    readonly session_id: SessionId
  }>`SELECT session_id FROM agent_sessions`.pipe(
    Effect.map((rows): ReadonlySet<SessionId> => new Set(rows.map((row) => row.session_id))),
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.sessionIds')
  )

  const directoryKeys = sql<{
    readonly directory_key: string
  }>`SELECT directory_key FROM projects`.pipe(
    Effect.map((rows): ReadonlySet<string> => new Set(rows.map((row) => row.directory_key))),
    Effect.mapError((cause) => new WorkspaceLoadError({ cause })),
    Effect.withSpan('WorkspaceStore.directoryKeys')
  )

  return {
    load,
    save,
    sessionIds,
    directoryKeys,
    unreadable,
    deleteUnreadable,
    holders,
    resolvedImports,
    recordImportResolution,
    hasWorkspace
  }
})

const importLegacyWorkspace = Effect.fn('WorkspaceStore.importLegacyWorkspace')(function* (
  userDataPath: string,
  store: Effect.Success<typeof makeStore>
) {
  if (yield* store.hasWorkspace) return
  const imported = yield* readLegacyWorkspace(userDataPath)
  if (Option.isNone(imported)) return
  yield* store.save(imported.value)
  yield* markImported(userDataPath)
})

/**
 * Builds the live {@link WorkspaceStore} over the plugin database. When the database holds no workspace,
 * building it imports the `workspace.json` an earlier version of dia left in `userDataPath` and
 * keeps the original file as `workspace.imported.json`; a missing, unreadable or malformed file is
 * logged and left in place, and the store starts empty. A tab whose session id or worktree path an
 * earlier tab in the file already holds is not imported and is logged. Building fails with
 * {@link WorkspaceLoadError} only when the plugin database cannot be read or written. Requires `SqlClient`
 * over a database with `workspaceMigrations`, `FileSystem`, `Path` and `Crypto`.
 */
export const makeWorkspaceStoreLive = (userDataPath: string) =>
  Layer.effect(
    WorkspaceStore,
    Effect.gen(function* () {
      const store = yield* makeStore
      yield* importLegacyWorkspace(userDataPath, store).pipe(
        Effect.mapError((cause) => new WorkspaceLoadError({ cause }))
      )
      return WorkspaceStore.of({
        load: store.load,
        save: store.save,
        sessionIds: store.sessionIds,
        directoryKeys: store.directoryKeys,
        unreadable: store.unreadable,
        deleteUnreadable: store.deleteUnreadable,
        holders: store.holders,
        resolvedImports: store.resolvedImports,
        recordImportResolution: store.recordImportResolution
      })
    })
  )
