import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@dia/renderer-plugin'
import { useAtomSet } from '@effect/atom-react'
import { selectedDirectoryAtom, useProjects } from './hooks/use-selected-project'

const NO_PROJECT = 'none'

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
