import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  userProjects,
  useWorkspace
} from '@dia/renderer-plugin'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'

const selectedDirectoryAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive)

const NO_PROJECT = 'none'

function useProjects() {
  const chosen = useAtomValue(selectedDirectoryAtom)
  const workspace = useWorkspace()
  const projects = workspace === undefined ? [] : userProjects(workspace)
  return { projects, selected: projects.find((entry) => entry.project.directory === chosen) }
}

/**
 * The project directory the Plugins and Marketplaces tabs act on, chosen with
 * {@link ProjectPicker}; `undefined` when none is chosen or it is no longer registered.
 */
export function useSelectedDirectory(): string | undefined {
  return useProjects().selected?.project.directory
}

/** Chooses the project whose `project` and `local` scopes are shown and written. */
export function ProjectPicker() {
  const { projects, selected } = useProjects()
  const directory = selected?.project.directory
  const select = useAtomSet(selectedDirectoryAtom)

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">Project</span>
      <Select
        value={directory ?? NO_PROJECT}
        onValueChange={(value) => select(value === NO_PROJECT ? null : value)}
      >
        <SelectTrigger className="w-full sm:w-64" aria-label="Project">
          <SelectValue>{selected?.project.displayName ?? 'No project'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={NO_PROJECT}>No project</SelectItem>
            {projects.map(({ project }) => (
              <SelectItem key={project.projectId} value={project.directory}>
                {project.displayName}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {directory === undefined ? (
        <span className="text-xs text-muted-foreground">
          Choose a project to see and change its project and local scopes.
        </span>
      ) : null}
    </div>
  )
}
