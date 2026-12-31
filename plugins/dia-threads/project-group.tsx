import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  cn,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  useProvided
} from '@dia/renderer-plugin'
import {
  ProjectTarget,
  WorkspaceUiKey,
  workspaceActionsOrAbsent
} from '@dia-plugin/dia-workspace/ui'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronRightIcon, PlusIcon } from 'lucide-react'
import type { Retirement } from './background-retirement'
import { headerKey, type OverviewGroup, type OverviewRow, rowKey } from './overview'
import { StatusIndicator, statusLabel } from './status-indicator'
import { type SelectClick, ThreadRow } from './thread-row'

interface ProjectGroupProps {
  readonly group: OverviewGroup
  readonly open: boolean
  readonly narrowing: boolean
  readonly dragging: boolean
  readonly iconMode: boolean
  readonly visibleTab: PaneId | null
  readonly renaming: PaneId | null
  readonly tabStop: string | null
  readonly onToggle: () => void
  readonly onRename: (paneId: PaneId | null) => void
  readonly onRetire: (paneId: PaneId, retirement: Retirement) => void
  readonly onImport: () => void
  readonly onRemove: () => void
  /** The pane ids of this project's rows in the sidebar's selection. */
  readonly selection: ReadonlyArray<PaneId>
  readonly onSelectClick: (paneId: PaneId, click: SelectClick) => void
  readonly onSelectAll: () => void
  /** How many open threads `Archive all N threads…` would archive; the item is shown from 2. */
  readonly archivableCount: number
  readonly onArchiveSelection: () => void
  readonly onArchiveAll: () => void
}

/**
 * One project in the overview: a header that toggles the group, carries the project menu and is
 * the drag handle, then the project's agent rows while the group is open. The project menu can
 * select every shown row and archive every open thread; a row in a selection of 2 or more offers
 * archiving the selection.
 */
export function ProjectGroup({
  group,
  open,
  narrowing,
  dragging,
  iconMode,
  visibleTab,
  renaming,
  tabStop,
  onToggle,
  onRename,
  onRetire,
  onImport,
  onRemove,
  selection,
  onSelectClick,
  onSelectAll,
  archivableCount,
  onArchiveSelection,
  onArchiveAll
}: ProjectGroupProps) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const { project } = group
  const {
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    attributes,
    listeners
  } = useSortable({ id: project.projectId, disabled: iconMode })
  const count = narrowing ? `${group.shown} of ${group.total}` : String(group.total)
  const showRows = open && !dragging
  const urgent = group.mostUrgent
  const renderRow = (row: OverviewRow) => {
    const inSelection = selection.includes(row.paneId)
    return (
      <ThreadRow
        key={row.paneId}
        row={row}
        projectName={project.displayName}
        selected={row.paneId === visibleTab}
        renaming={row.paneId === renaming}
        tabbable={tabStop === rowKey(row.paneId)}
        onRename={(next) => onRename(next ? row.paneId : null)}
        onRetire={(retirement) => onRetire(row.paneId, retirement)}
        inSelection={inSelection}
        onSelectClick={(click) => onSelectClick(row.paneId, click)}
        bulkArchive={
          inSelection && selection.length > 1
            ? { count: selection.length, onArchive: onArchiveSelection }
            : undefined
        }
      />
    )
  }
  return (
    <SidebarGroup
      ref={setNodeRef}
      role="group"
      style={{
        transform: CSS.Translate.toString(transform),
        transition
      }}
      aria-label={project.displayName}
      className={cn('group/project', isDragging && 'relative z-10 opacity-80')}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <SidebarGroupLabel
              render={
                <button
                  type="button"
                  ref={setActivatorNodeRef}
                  data-nav={headerKey(project.projectId)}
                  {...attributes}
                  tabIndex={tabStop === headerKey(project.projectId) ? 0 : -1}
                  {...listeners}
                  aria-roledescription="sortable project"
                  aria-expanded={open}
                  aria-label={`${project.displayName}, ${count} ${group.total === 1 ? 'thread' : 'threads'}${open ? '' : `, ${statusLabel(urgent)}`}`}
                  onClick={onToggle}
                  onKeyDown={(event) => listeners?.onKeyDown?.(event)}
                  className={cn(
                    'w-full cursor-default gap-1.5 pr-8 pl-1.5 text-left hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden',
                    isDragging && 'bg-sidebar-accent ring-2 ring-sidebar-ring'
                  )}
                >
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none',
                      open && 'rotate-90'
                    )}
                  />
                  <span className="truncate text-sm font-medium text-foreground">
                    {project.displayName}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-1.5">
                    {!open && <StatusIndicator status={urgent} />}
                    <span className="min-w-4 text-right text-xs tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </span>
                </button>
              }
            />
          }
        />
        <ContextMenuContent className="w-52">
          <ContextMenuGroup>
            <ContextMenuItem
              onClick={() =>
                actions.newThread(ProjectTarget.make({ projectId: project.projectId }))
              }
            >
              New thread
            </ContextMenuItem>
            <ContextMenuItem onClick={() => void window.dia.revealPath(project.directory)}>
              Reveal in Explorer
            </ContextMenuItem>
            <ContextMenuItem onClick={onImport}>Import existing sessions…</ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem disabled={!showRows || group.rows.length === 0} onClick={onSelectAll}>
              Select all threads
            </ContextMenuItem>
            {archivableCount > 1 && (
              <ContextMenuItem onClick={onArchiveAll}>
                {`Archive all ${archivableCount} threads…`}
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem variant="destructive" onClick={onRemove}>
              Remove project
            </ContextMenuItem>
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
      <SidebarGroupAction
        tabIndex={-1}
        aria-label={`New thread in ${project.displayName}`}
        onClick={() => actions.newThread(ProjectTarget.make({ projectId: project.projectId }))}
        className="opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100"
      >
        <PlusIcon />
      </SidebarGroupAction>
      {showRows && (
        <SidebarGroupContent>
          <SidebarMenu className="gap-0">{group.rows.map(renderRow)}</SidebarMenu>
        </SidebarGroupContent>
      )}
    </SidebarGroup>
  )
}
