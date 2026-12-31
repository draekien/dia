import { useServiceAtom } from '@dia/renderer-plugin'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { userProjects } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'

/** The directory chosen for the Plugins and Marketplaces tabs; `null` when none is chosen. */
export const selectedDirectoryAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive)

/**
 * The registered projects and the one {@link selectedDirectoryAtom} names; `selected` is
 * `undefined` when none is chosen or it is no longer registered.
 */
export function useProjects() {
  const chosen = useAtomValue(selectedDirectoryAtom)
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  const projects = workspace === undefined ? [] : userProjects(workspace)
  return { projects, selected: projects.find((entry) => entry.project.directory === chosen) }
}

/**
 * The project directory the Plugins and Marketplaces tabs act on, chosen with
 * `ProjectPicker`; `undefined` when none is chosen or it is no longer registered.
 */
export function useSelectedDirectory(): string | undefined {
  return useProjects().selected?.project.directory
}
