import type { PluginServices, PluginSetup } from '@dia/plugin'
import { atomRegistry, callHostWhenServed, followHost } from '@dia/renderer-plugin'
import { Effect, Option, Stream } from 'effect'
import { makeWorkspaceActions, sendCommand } from './actions'
import {
  FollowSaveStatus,
  FollowWorkspace,
  FollowWorkspaceProblems,
  GetProjectsFolder,
  SelectTab,
  type WorkspaceUpdate
} from './calls'
import { draftsSentTo } from './drafts'
import { WorkspaceUiKey } from './ui'
import { closesNewThreadForm, closesOpenPage } from './view'
import type { Workspace } from './workspace'
import { makeWorkspaceAtoms, type WorkspaceAtoms } from './workspace-atoms'

const completeSentDrafts = (atoms: WorkspaceAtoms, workspace: Workspace) =>
  Effect.gen(function* () {
    const drafts = atomRegistry.get(atoms.drafts)
    const sent = draftsSentTo(drafts, workspace)
    const last = sent.at(-1)
    if (last === undefined) return
    atomRegistry.set(
      atoms.drafts,
      drafts.filter((draft) => !sent.includes(draft))
    )
    atomRegistry.set(atoms.lastTarget, last.target)
    yield* Effect.logInfo('Completed drafts whose tab was created', { count: sent.length })
  })

const applyWorkspace = (plugin: string, atoms: WorkspaceAtoms, update: WorkspaceUpdate) =>
  Effect.gen(function* () {
    const { workspace } = update
    atomRegistry.set(atoms.workspace, workspace)
    yield* completeSentDrafts(atoms, workspace)
    const form = atomRegistry.get(atoms.newThreadForm)
    if (Option.isSome(form) && closesNewThreadForm(form.value, workspace)) {
      atomRegistry.set(atoms.newThreadForm, Option.none())
    }
    const page = atomRegistry.get(atoms.openPage)
    if (Option.isSome(page) && closesOpenPage(page.value, workspace)) {
      yield* Effect.logDebug('The workspace showed a tab, closing the open page')
      atomRegistry.set(atoms.openPage, Option.none())
    }
    if (update._tag === 'WorkspaceSnapshot' && workspace.visibleTab !== null) {
      yield* Effect.logDebug('Resuming the visible tab', { paneId: workspace.visibleTab })
      sendCommand(plugin, SelectTab, { paneId: workspace.visibleTab })
    }
  })

const followWorkspace = (ctx: PluginServices, atoms: WorkspaceAtoms) =>
  followHost(ctx, FollowWorkspace, {}).pipe(
    Stream.runForEach((update) =>
      Option.isSome(update) ? applyWorkspace(ctx.name, atoms, update.value) : Effect.void
    ),
    Effect.catch((error) => Effect.logError('Stopped following the workspace', { error }))
  )

const followProblems = (ctx: PluginServices, atoms: WorkspaceAtoms) =>
  followHost(ctx, FollowWorkspaceProblems, {}).pipe(
    Stream.runForEach((problems) =>
      Effect.sync(() => {
        if (Option.isSome(problems)) atomRegistry.set(atoms.problems, problems.value)
      })
    ),
    Effect.catch((error) => {
      atomRegistry.set(atoms.problems, [])
      return Effect.logWarning('Could not list the workspace problems', { error })
    })
  )

const followSaveStatus = (ctx: PluginServices, atoms: WorkspaceAtoms) =>
  followHost(ctx, FollowSaveStatus, {}).pipe(
    Stream.runForEach((status) =>
      Effect.sync(() => {
        if (Option.isSome(status)) atomRegistry.set(atoms.saveProblem, status.value.problem)
      })
    ),
    Effect.catch((error) => Effect.logError('Stopped following the save status', { error }))
  )

const loadProjectsFolder = (ctx: PluginServices, atoms: WorkspaceAtoms) =>
  callHostWhenServed(ctx.name, GetProjectsFolder, {}).pipe(
    Effect.flatMap((folder) =>
      Effect.sync(() => {
        if (Option.isNone(atomRegistry.get(atoms.chosenProjectsFolder))) {
          atomRegistry.set(atoms.chosenProjectsFolder, Option.some(folder))
        }
      })
    ),
    Effect.catchCause((cause) => Effect.logWarning('Could not read the projects folder', { cause }))
  )

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const atoms = makeWorkspaceAtoms()
    yield* followWorkspace(ctx, atoms).pipe(Effect.forkScoped)
    yield* followProblems(ctx, atoms).pipe(Effect.forkScoped)
    yield* followSaveStatus(ctx, atoms).pipe(Effect.forkScoped)
    yield* loadProjectsFolder(ctx, atoms).pipe(Effect.forkScoped)
    yield* ctx.provide(WorkspaceUiKey, {
      workspace: atoms.workspace,
      view: atoms.view,
      drafts: atoms.drafts,
      problems: atoms.problems,
      saveProblem: atoms.saveProblem,
      projectsFolder: atoms.projectsFolder,
      actions: makeWorkspaceActions(ctx.name, atoms)
    })
    yield* Effect.logInfo('Workspace state provided', { plugin: ctx.name })
  })

export default setup
