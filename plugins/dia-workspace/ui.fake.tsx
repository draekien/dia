import type { PluginServices, PluginSetup } from '@dia/plugin'
import {
  type Draft,
  type View,
  type WorkspaceActions,
  type WorkspaceUi,
  WorkspaceUiKey,
  workspaceActionsOrAbsent
} from '@dia-plugin/dia-workspace/ui'
import type { Workspace, WorkspaceProblem } from '@dia-plugin/dia-workspace/workspace'
import { Atom } from 'effect/reactivity'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { makeWorkspaceActions } from './actions'
import { makeWorkspaceAtoms } from './workspace-atoms'

/**
 * A `WorkspaceUi` for a component test. Each getter of `state` is read when its atom is first used.
 * An action not in `actions` behaves as it does while the workspace is not provided.
 */
export const fakeWorkspaceUi = (
  state: {
    readonly workspace?: () => Workspace | undefined
    readonly view?: () => View | undefined
    readonly drafts?: () => ReadonlyArray<Draft>
    readonly problems?: () => ReadonlyArray<WorkspaceProblem>
    readonly saveProblem?: () => string | null
    readonly projectsFolder?: () => string | null
  },
  actions: Partial<WorkspaceActions> = {}
): WorkspaceUi => ({
  workspace: Atom.make(() => state.workspace?.()),
  view: Atom.make(() => state.view?.()),
  drafts: Atom.make(() => state.drafts?.() ?? []),
  problems: Atom.make(() => state.problems?.() ?? []),
  saveProblem: Atom.make(() => state.saveProblem?.() ?? null),
  projectsFolder: Atom.make(() => state.projectsFolder?.() ?? null),
  actions: { ...workspaceActionsOrAbsent(undefined), ...actions }
})

/** The renderer plugin that provides `ui` under `WorkspaceUiKey`, for a test registry. */
export const workspaceUiPlugin =
  (ui: WorkspaceUi): PluginSetup<PluginServices> =>
  (ctx) =>
    ctx.provide(WorkspaceUiKey, ui)

/**
 * Provides `ui` under `WorkspaceUiKey` in a fresh renderer registry, for a component test.
 * `others` are loaded into the same registry, keyed by plugin name.
 */
export const provideWorkspaceUi = (
  ui: WorkspaceUi,
  others: Record<string, PluginSetup<PluginServices>> = {}
) => startRendererRegistry({ ...others, 'dia-workspace': workspaceUiPlugin(ui) })

/**
 * A `WorkspaceUi` over new atoms and the plugin's own actions, for a test that stubs
 * `window.dia.plugins`. Set `atoms.workspace` through `atomRegistry` to give it a workspace.
 */
export const createWorkspaceUi = () => {
  const atoms = makeWorkspaceAtoms()
  const ui: WorkspaceUi = {
    workspace: atoms.workspace,
    view: atoms.view,
    drafts: atoms.drafts,
    problems: atoms.problems,
    saveProblem: atoms.saveProblem,
    projectsFolder: atoms.projectsFolder,
    actions: makeWorkspaceActions('dia-workspace', atoms)
  }
  return { atoms, ui }
}

/**
 * `WorkspaceActions` for a test that stubs `window.dia`: an action is `window.dia`'s member of the
 * same name when there is one, else the one in `overrides`, else it behaves as it does while the
 * workspace is not provided.
 */
export const bridgedActions = (overrides: Partial<WorkspaceActions> = {}): WorkspaceActions =>
  new Proxy(
    { ...workspaceActionsOrAbsent(undefined), ...overrides },
    {
      get: (actions, name) =>
        Reflect.get(Reflect.get(window, 'dia') ?? {}, name) ?? Reflect.get(actions, name)
    }
  )
