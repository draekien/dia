import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  List,
  type ListInstance,
  ListRow,
  ListRowAction,
  ListRowDescription,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  PluginBoundary,
  PluginFailed,
  projectsFolderAtom,
  SettingsSectionHeading,
  useList,
  useListKeyboard,
  useListRow,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import type { SettingsPageProps } from '@dia-plugin/dia-settings/slots'
import {
  REGISTER_PROJECT_REFUSAL_TEXT,
  WorkspaceUiKey,
  workspaceActionsOrAbsent
} from '@dia-plugin/dia-workspace/ui'
import {
  type Project,
  type ProjectEntry,
  type ProjectId,
  userProjects
} from '@dia-plugin/dia-workspace/workspace'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { ChevronLeftIcon, EllipsisIcon, FolderPlusIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ImportSessionsDialog } from './import-sessions-dialog'
import { RemoveProjectDialog } from './remove-project-dialog'
import { ProjectSettingsSlot } from './slots'

function NoProjects() {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const [refusal, setRefusal] = useState<string | null>(null)
  const addProject = () =>
    void actions
      .registerProject()
      .then((result) =>
        setRefusal(result == null ? null : REGISTER_PROJECT_REFUSAL_TEXT[result._tag])
      )
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>No projects</EmptyTitle>
        <EmptyDescription>Add a directory to start threads in it.</EmptyDescription>
      </EmptyHeader>
      <Button variant="outline" onClick={addProject}>
        <FolderPlusIcon data-icon="inline-start" />
        Add project
      </Button>
      {refusal === null ? null : <p className="text-sm text-destructive">{refusal}</p>}
    </Empty>
  )
}

function ProjectsFolder() {
  const projectsFolder = useAtomValue(projectsFolderAtom)
  const setProjectsFolder = useAtomSet(projectsFolderAtom)
  const choose = () =>
    void window.dia
      .pickDirectory(projectsFolder)
      .then((folder) => {
        if (folder !== null) setProjectsFolder(folder)
      })
      .catch((cause: unknown) =>
        Effect.runSync(Effect.logWarning('Could not open the projects folder picker', { cause }))
      )
  return (
    <section className="flex flex-col gap-3" aria-labelledby="projects-folder-heading">
      <div className="flex flex-col gap-1">
        <SettingsSectionHeading id="projects-folder-heading">
          Projects folder
        </SettingsSectionHeading>
        <p className="text-xs text-muted-foreground">Add project opens the folder picker here.</p>
      </div>
      <div className="flex items-center justify-between gap-4">
        {projectsFolder === null ? (
          <span className="text-sm text-muted-foreground">Not set</span>
        ) : (
          <span
            className="min-w-0 truncate font-mono text-xs text-foreground"
            title={projectsFolder}
          >
            {projectsFolder}
          </span>
        )}
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" onClick={choose}>
            Choose…
          </Button>
          <Button
            variant="ghost"
            disabled={projectsFolder === null}
            onClick={() => setProjectsFolder(null)}
          >
            Clear
          </Button>
        </div>
      </div>
    </section>
  )
}

function ProjectRow({
  list,
  entry,
  onOpen,
  onImport,
  onRemove
}: {
  readonly list: ListInstance
  readonly entry: ProjectEntry
  readonly onOpen: () => void
  readonly onImport: (trigger: HTMLElement | null) => void
  readonly onRemove: (trigger: HTMLElement | null) => void
}) {
  const { project } = entry
  const row = useListRow(list, project.projectId)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <ListRow {...row.rowProps}>
      <ListRowLink
        {...row.linkProps}
        render={<button type="button" />}
        className="text-left"
        title={project.directory}
        onClick={onOpen}
      >
        <ListRowSubject>
          <ListRowName>{project.displayName}</ListRowName>
          <ListRowDescription className="font-mono text-xs">{project.directory}</ListRowDescription>
        </ListRowSubject>
      </ListRowLink>
      <DropdownMenu>
        <DropdownMenuTrigger render={<ListRowAction ref={trigger} label="More actions" />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => void window.dia.revealPath(project.directory)}>
              Reveal in Explorer
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onImport(trigger.current)}>
              Import existing sessions…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => onRemove(trigger.current)}>
              Remove project
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </ListRow>
  )
}

function ProjectPage({
  project,
  onBack
}: {
  readonly project: Project
  readonly onBack: () => void
}) {
  const sections = useList(ProjectSettingsSlot)
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6">
      <div className="flex flex-col items-start gap-2">
        <Button size="sm" variant="ghost" className="-ml-2 text-muted-foreground" onClick={onBack}>
          <ChevronLeftIcon data-icon="inline-start" />
          Projects
        </Button>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-medium text-foreground">{project.displayName}</h2>
          <p className="truncate font-mono text-xs text-muted-foreground" title={project.directory}>
            {project.directory}
          </p>
        </div>
      </div>
      {sections.length === 0 ? (
        <p className="text-sm text-muted-foreground">No plugin adds settings for a project.</p>
      ) : (
        sections.map((section) => (
          <PluginBoundary
            key={`${section.key.plugin}/${section.id}`}
            plugin={section.key.plugin}
            at={ProjectSettingsSlot.name}
            resetKey={section.component}
            fallback={(error, retry) => (
              <PluginFailed plugin={section.key.plugin} error={error} onRetry={retry} />
            )}
          >
            <section.component project={project} />
          </PluginBoundary>
        ))
      )}
    </div>
  )
}

/**
 * The Projects page of the Settings dialog: the projects folder Add project opens the picker in,
 * with Choose… and Clear, then every project the user added, in the user's order, with
 * its name, directory and a menu to reveal it in the file manager, import its existing sessions or
 * remove it. Clicking a project shows its page, the sections other plugins add to
 * `ProjectSettingsSlot`, as the page's section (`requestedSection` is its project id); a section
 * naming no project shows the list. Import existing sessions opens {@link ImportSessionsDialog};
 * Remove project opens {@link RemoveProjectDialog}. With no project it offers Add project. Renders nothing until the
 * workspace has loaded. Render it inside a scrolling container.
 */
export function ProjectsSettings({
  requestedSection,
  lastSection,
  onSectionShown
}: SettingsPageProps) {
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  const list = useListKeyboard()
  const [removing, setRemoving] = useState<{
    readonly projectId: ProjectId
    readonly trigger: HTMLElement | null
  } | null>(null)
  const [importing, setImporting] = useState<{
    readonly projectId: ProjectId
    readonly trigger: HTMLElement | null
  } | null>(null)
  const projects = workspace === undefined ? undefined : userProjects(workspace)
  const shown = projects?.find((entry) => entry.project.projectId === requestedSection)?.project

  useEffect(() => {
    if (projects === undefined || shown?.projectId === lastSection) return
    onSectionShown(
      shown === undefined ? undefined : { id: shown.projectId, label: shown.displayName }
    )
  })

  if (projects === undefined) return null
  if (shown !== undefined) {
    return <ProjectPage project={shown} onBack={() => onSectionShown(undefined)} />
  }
  const removingEntry = projects.find((entry) => entry.project.projectId === removing?.projectId)
  const importingEntry = projects.find((entry) => entry.project.projectId === importing?.projectId)
  const importInto = (projectId: ProjectId, trigger: HTMLElement | null) => {
    Effect.runFork(Effect.logDebug('Opening session import from Settings', { projectId }))
    setImporting({ projectId, trigger })
  }
  const remove = (projectId: ProjectId, trigger: HTMLElement | null) => {
    Effect.runFork(Effect.logDebug('Confirming removal of a project from Settings', { projectId }))
    setRemoving({ projectId, trigger })
  }
  const open = (project: Project) => {
    Effect.runFork(
      Effect.logDebug('Showing a project in Settings', { projectId: project.projectId })
    )
    onSectionShown({ id: project.projectId, label: project.displayName })
  }
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <ProjectsFolder />
      <section className="flex flex-col gap-4" aria-labelledby="projects-heading">
        <SettingsSectionHeading id="projects-heading">Projects</SettingsSectionHeading>
        {projects.length === 0 ? (
          <NoProjects />
        ) : (
          <List {...list.getListProps()} aria-labelledby="projects-heading">
            {projects.map((entry) => (
              <ProjectRow
                key={entry.project.projectId}
                list={list}
                entry={entry}
                onOpen={() => open(entry.project)}
                onImport={(trigger) => importInto(entry.project.projectId, trigger)}
                onRemove={(trigger) => remove(entry.project.projectId, trigger)}
              />
            ))}
          </List>
        )}
      </section>
      {importingEntry === undefined ? null : (
        <ImportSessionsDialog
          key={importingEntry.project.projectId}
          project={importingEntry.project}
          onClose={() => setImporting(null)}
          returnFocus={importing?.trigger}
        />
      )}
      {removingEntry === undefined ? null : (
        <RemoveProjectDialog
          key={removingEntry.project.projectId}
          entry={removingEntry}
          onClose={() => setRemoving(null)}
          returnFocus={removing?.trigger}
        />
      )}
    </div>
  )
}
