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

/**
 * The project directory the Plugins and Marketplaces tabs act on, chosen with
 * {@link ProjectPicker}; `undefined` when none is chosen or it is no longer registered.
 */
export function useSelectedDirectory(): string | undefined {
  const chosen = useAtomValue(selectedDirectoryAtom)
  const workspace = useWorkspace()
  if (workspace === undefined) return undefined
  return userProjects(workspace).find((entry) => entry.project.directory === chosen)?.project
    .directory
}

/** Chooses the project whose `project` and `local` scopes are shown and written. */
export function ProjectPicker() {
  const workspace = useWorkspace()
  const directory = useSelectedDirectory()
  const select = useAtomSet(selectedDirectoryAtom)
  const projects = workspace === undefined ? [] : userProjects(workspace)
  const chosen = projects.find((entry) => entry.project.directory === directory)

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">Project</span>
      <Select
        value={directory ?? NO_PROJECT}
        onValueChange={(value) => select(value === NO_PROJECT ? null : value)}
      >
        <SelectTrigger className="w-full sm:w-64" aria-label="Project">
          <SelectValue>{chosen?.project.displayName ?? 'No project'}</SelectValue>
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
