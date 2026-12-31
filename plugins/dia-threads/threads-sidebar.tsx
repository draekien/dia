import {
  Button,
  cn,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  EntryLabelContent,
  PluginBoundary,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useList,
  useProvided,
  useServiceAtom,
  useSidebar
} from '@dia/renderer-plugin'
import { type Page, PagesSlot, SidebarSectionsSlot } from '@dia-plugin/dia-layout/slots'
import type { RunSummary } from '@dia-plugin/dia-run-events/summaries'
import { NO_SUMMARIES, RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import {
  REGISTER_PROJECT_REFUSAL_TEXT,
  WorkspaceUiKey,
  workspaceActionsOrAbsent
} from '@dia-plugin/dia-workspace/ui'
import {
  type PaneId,
  tabOf,
  userProjects,
  type Workspace
} from '@dia-plugin/dia-workspace/workspace'
import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { useAtomValue } from '@effect/atom-react'
import { ProjectId } from '@shared/domain/project'
import type { ListEntry } from '@shared/plugin/list-slot'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { Array as Arr, Effect, Option, Result, Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { FolderPlusIcon, PlusIcon, SearchIcon, SquarePenIcon } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArchiveFailureDialog } from './archive-failure-dialog'
import {
  type Retirement,
  retireInBackground,
  retirementOf,
  retirementTargetOf
} from './background-retirement'
import { BulkArchiveDialog } from './bulk-archive-dialog'
import { DraftsGroup } from './drafts-group'
import { FilterPopover } from './filter-popover'
import { useImportOffer } from './hooks/use-import-offer'
import { ImportSessionsDialog } from './import-sessions-dialog'
import {
  buildMetaRows,
  buildOverview,
  filtersApply,
  headerKey,
  type NavigationTarget,
  NO_FILTERS,
  navigationOrder,
  type OverviewFilters,
  type OverviewGroup,
  type OverviewRow,
  rowKey,
  STATUS_TAGS,
  type StatusTag,
  selectionRange
} from './overview'
import { ProjectGroup } from './project-group'
import { RemoveProjectDialog } from './remove-project-dialog'
import { RetireThreadDialog } from './retire-thread-dialog'
import { type MetaThreadSource, MetaThreadSourcesSlot } from './slots'
import { StatusIndicator, statusLabel } from './status-indicator'
import { type SelectClick, ThreadRow } from './thread-row'

interface Selection {
  readonly projectId: ProjectId
  readonly paneIds: ReadonlyArray<PaneId>
  readonly anchor: PaneId | null
  readonly filters: OverviewFilters
  readonly iconMode: boolean
}

interface BulkArchive {
  readonly projectId: ProjectId
  readonly paneIds: ReadonlyArray<PaneId>
}

const notRetiring = (paneId: PaneId): boolean => retirementOf(paneId) === null

const archivablePanes = (workspace: Workspace, projectId: ProjectId): ReadonlyArray<PaneId> =>
  (workspace.projects.find((entry) => entry.project.projectId === projectId)?.tabs ?? [])
    .filter((tab) => tab.owner === undefined && !tab.archived)
    .map((tab) => tab.config.paneId)
    .filter(notRetiring)

const COLLAPSED_KEY = 'dia.threads.collapsed'
const LEGACY_COLLAPSED_KEY = 'dia.agent-overview.collapsed'

const decodeCollapsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(ProjectId)))

const readCollapsed = (): ReadonlySet<ProjectId> => {
  const stored =
    localStorage.getItem(COLLAPSED_KEY) ?? localStorage.getItem(LEGACY_COLLAPSED_KEY) ?? '[]'
  return new Set(Option.getOrElse(decodeCollapsed(stored), () => []))
}

const navKey = (target: NavigationTarget): string => {
  switch (target._tag) {
    case 'HeaderTarget':
      return headerKey(target.projectId)
    case 'RowTarget':
      return rowKey(target.paneId)
  }
}

const NO_COLLAPSED: ReadonlySet<ProjectId> = new Set()

const focusNav = (container: HTMLElement, key: string): void =>
  container.querySelector<HTMLElement>(`[data-nav="${key}"]`)?.focus()

const statusCounts = (workspace: Workspace, summaries: ReadonlyMap<PaneId, RunSummary>) => {
  const counts = Object.fromEntries(STATUS_TAGS.map((tag) => [tag, 0])) as Record<StatusTag, number>
  const count = (paneId: PaneId) => {
    counts[summaries.get(paneId)?.status._tag ?? 'StatusIdle'] += 1
  }
  for (const entry of userProjects(workspace)) {
    for (const tab of entry.tabs) {
      if (!tab.archived && tab.owner === undefined) count(tab.config.paneId)
    }
  }
  return counts
}

const orderGroups = (
  groups: ReadonlyArray<OverviewGroup>,
  order: ReadonlyArray<ProjectId> | null
): ReadonlyArray<OverviewGroup> =>
  order === null
    ? groups
    : [...groups].sort(
        (a, b) => order.indexOf(a.project.projectId) - order.indexOf(b.project.projectId)
      )

const SEARCH_THREADS = 'Mod+P'
const NEW_THREAD = 'Mod+N'

function Kbd({ children }: { readonly children: React.ReactNode }) {
  return (
    <kbd className="pointer-events-none rounded-sm border border-border px-1 font-sans text-[0.6875rem] leading-4 text-muted-foreground">
      {children}
    </kbd>
  )
}

function MetaMarker() {
  return <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-primary/60" />
}

interface MetaGroupProps {
  readonly sources: ReadonlyArray<ListEntry<MetaThreadSource>>
  readonly rows: ReadonlyArray<OverviewRow>
  readonly visibleTab: PaneId | null
  readonly renaming: PaneId | null
  readonly tabStop: string | null
  readonly onRename: (paneId: PaneId | null) => void
  readonly onRetire: (paneId: PaneId, retirement: Retirement) => void
}

const ACTION_SPACING_REM = 1.5

function MetaGroup({
  sources,
  rows,
  visibleTab,
  renaming,
  tabStop,
  onRename,
  onRetire
}: MetaGroupProps) {
  return (
    <SidebarGroup className="group/meta">
      <SidebarMenu className="gap-0">
        <SidebarMenuItem>
          <SidebarMenuButton
            render={<div />}
            tooltip="Meta, no open proposals"
            className={cn(
              'cursor-default group-data-[collapsible=icon]:justify-center',
              sources.length > 0 && 'pr-8'
            )}
          >
            <span className="sr-only">Meta, no open proposals</span>
            <MetaMarker />
            <span
              aria-hidden
              className="text-sm font-medium text-foreground group-data-[collapsible=icon]:hidden"
            >
              Meta
            </span>
            <span
              aria-hidden
              className="ml-auto text-xs text-muted-foreground group-data-[collapsible=icon]:hidden"
            >
              No open proposals
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {rows.map((row) => (
          <ThreadRow
            key={row.paneId}
            row={row}
            projectName={null}
            selected={row.paneId === visibleTab}
            renaming={row.paneId === renaming}
            tabbable={tabStop === rowKey(row.paneId)}
            onRename={(next) => onRename(next ? row.paneId : null)}
            onRetire={(retirement) => onRetire(row.paneId, retirement)}
          />
        ))}
      </SidebarMenu>
      {sources.map((source, index) => (
        <PluginBoundary
          key={`${source.key.plugin}.${source.key.id}`}
          plugin={source.key.plugin}
          at={MetaThreadSourcesSlot.name}
          resetKey={source}
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <SidebarGroupAction
                  tabIndex={-1}
                  aria-label={source.newThreadLabel}
                  onClick={source.newThread}
                  style={
                    index === 0 ? undefined : { right: `${0.75 + index * ACTION_SPACING_REM}rem` }
                  }
                  className="opacity-0 group-focus-within/meta:opacity-100 group-hover/meta:opacity-100"
                >
                  <PlusIcon />
                </SidebarGroupAction>
              }
            />
            <TooltipContent>{source.newThreadLabel}</TooltipContent>
          </Tooltip>
        </PluginBoundary>
      ))}
    </SidebarGroup>
  )
}

const NO_TAB = Atom.make<string | null>(null)

type PageListEntry = ReturnType<typeof useList<Page>>[number]

function PageEntry({ page }: { readonly page: PageListEntry }) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const tab = useAtomValue(page.tab ?? NO_TAB)
  const view = useServiceAtom(WorkspaceUiKey, (ui) => ui.view, undefined)
  const summary = useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES).get(
    tab ?? ''
  )
  const Icon = page.icon
  const active =
    tab === null
      ? view?._tag === 'PageView' && view.plugin === page.key.plugin && view.id === page.key.id
      : view?._tag === 'TabView' && view.paneId === tab
  const status = tab === null || summary === undefined ? null : summary.status
  const tooltip = status === null ? page.label : `${page.label}, ${statusLabel(status)}`
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? 'page' : undefined}
        tooltip={tooltip}
        aria-label={tooltip}
        onClick={() => (tab === null ? actions.openPage(page.key) : actions.selectTab(tab))}
      >
        <Icon />
        <span>
          <EntryLabelContent at={PagesSlot.name} entry={page} />
        </span>
        {status !== null && (
          <span className="ml-auto flex group-data-[collapsible=icon]:hidden">
            <StatusIndicator status={status} />
          </span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

function PagesGroup() {
  const pages = useList(PagesSlot)
  if (pages.length === 0) return null
  return (
    <SidebarGroup className="pt-0">
      <SidebarMenu>
        {pages.map((page) => (
          <PluginBoundary
            key={`${page.key.plugin}.${page.key.id}`}
            plugin={page.key.plugin}
            at={PagesSlot.name}
            resetKey={page}
          >
            <PageEntry page={page} />
          </PluginBoundary>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function SectionsGroup({ iconMode }: { readonly iconMode: boolean }) {
  const sections = useList(SidebarSectionsSlot)
  return sections.map((section) => {
    const Section = section.component
    return (
      <PluginBoundary
        key={`${section.key.plugin}.${section.key.id}`}
        plugin={section.key.plugin}
        at={SidebarSectionsSlot.name}
        resetKey={Section}
      >
        <Section iconMode={iconMode} />
      </PluginBoundary>
    )
  })
}

function ThreadsCaption() {
  return (
    <SidebarGroup className="pb-0">
      <SidebarGroupLabel>Threads</SidebarGroupLabel>
    </SidebarGroup>
  )
}

function NoProjects({ onAdd }: { readonly onAdd: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-4">
      <p className="text-sm text-foreground">No projects yet</p>
      <p className="text-xs text-muted-foreground">
        Add a directory to start threads in it. dia never changes the directory itself.
      </p>
      <Button variant="outline" onClick={onAdd}>
        <FolderPlusIcon data-icon="inline-start" />
        Add project
      </Button>
    </div>
  )
}

const hasOpenThread = (workspace: Workspace): boolean =>
  userProjects(workspace).some((entry) =>
    entry.tabs.some((tab) => !tab.archived && tab.owner === undefined)
  )

function NoOpenThreads() {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  return (
    <Empty className="mx-2 w-auto flex-none border p-4">
      <EmptyHeader>
        <EmptyTitle>No threads</EmptyTitle>
        <EmptyDescription>Threads you start appear here.</EmptyDescription>
      </EmptyHeader>
      <Button size="sm" variant="outline" onClick={() => actions.newThread()}>
        <PlusIcon data-icon="inline-start" />
        New thread
      </Button>
    </Empty>
  )
}

function NoMatches({
  filters,
  onClear
}: {
  readonly filters: OverviewFilters
  readonly onClear: () => void
}) {
  const query = filters.query.trim()
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-4">
      <p className="text-sm text-foreground">
        {query === ''
          ? 'No threads match these filters.'
          : `No threads or projects match "${query}".`}
      </p>
      <Button size="sm" variant="outline" onClick={onClear}>
        Clear search and filters
      </Button>
    </div>
  )
}

/**
 * The threads sidebar: search, filters and add-project in its header, the Meta group, the pages and
 * the sidebar sections, then every user project as a collapsible, reorderable group of thread rows.
 * The Meta group lists the open tabs of each `MetaThreadSourcesSlot` source's owner as thread rows,
 * with a hover `+` per source. Render it inside a `SidebarProvider`. Cmd/Ctrl+P expands the sidebar
 * and focuses the search; while the sidebar is collapsed it shows Meta and one status dot per
 * thread.
 */
export function ThreadsSidebar() {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  const summaries = useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES)
  const { state, setOpen } = useSidebar()
  const iconMode = state === 'collapsed'
  const [filters, setFilters] = useState<OverviewFilters>(NO_FILTERS)
  const [collapsed, setCollapsed] = useState<ReadonlySet<ProjectId>>(readCollapsed)
  const [dragging, setDragging] = useState(false)
  const [dragOrder, setDragOrder] = useState<{
    readonly workspace: typeof workspace
    readonly ids: ReadonlyArray<ProjectId>
  } | null>(null)
  const order = dragOrder !== null && dragOrder.workspace === workspace ? dragOrder.ids : null
  const [renaming, setRenaming] = useState<PaneId | null>(null)
  const [removing, setRemoving] = useState<ProjectId | null>(null)
  const [importing, setImporting] = useState<ProjectId | null>(null)
  useImportOffer(setImporting)
  const [deleting, setDeleting] = useState<PaneId | null>(null)
  const [storedSelection, setSelection] = useState<Selection | null>(null)
  const [bulk, setBulk] = useState<BulkArchive | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tabStop, setTabStop] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLElement>(null)

  useEffect(() => localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed])), [collapsed])

  const focusSearch = () => {
    setOpen(true)
    requestAnimationFrame(() => searchRef.current?.focus())
  }
  useHotkey(SEARCH_THREADS, focusSearch)
  useHotkey(NEW_THREAD, () => actions.newThread())
  const format = useFormatForDisplay()

  const activeFilters = iconMode ? NO_FILTERS : filters
  const narrowing = filtersApply(activeFilters)
  const groups = useMemo(
    () =>
      workspace === undefined
        ? []
        : orderGroups(buildOverview(workspace, summaries, activeFilters), order),
    [workspace, summaries, activeFilters, order]
  )
  const metaSources = useList(MetaThreadSourcesSlot)
  const metaRows = useMemo(
    () =>
      workspace === undefined || narrowing
        ? []
        : buildMetaRows(workspace, summaries, new Set(metaSources.map((source) => source.owner))),
    [workspace, summaries, narrowing, metaSources]
  )
  const effectiveCollapsed = narrowing || iconMode ? NO_COLLAPSED : collapsed
  const targets = useMemo(
    () =>
      navigationOrder(metaRows, groups, effectiveCollapsed).filter(
        (target) => !iconMode || target._tag === 'RowTarget'
      ),
    [metaRows, groups, effectiveCollapsed, iconMode]
  )
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] }
    })
  )

  if (workspace === undefined) return <Sidebar collapsible="icon" />

  const nameOf = (id: string | number): string =>
    workspace.projects.find((entry) => entry.project.projectId === id)?.project.displayName ??
    String(id)
  const positionOf = (id: string | number): number =>
    groups.findIndex((group) => group.project.projectId === id) + 1
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${nameOf(active.id)}, position ${positionOf(active.id)} of ${groups.length}.`,
    onDragOver: ({ active, over }) =>
      over === null
        ? `${nameOf(active.id)} is not over a position.`
        : `${nameOf(active.id)} moved to position ${positionOf(over.id)} of ${groups.length}.`,
    onDragEnd: ({ active, over }) =>
      over === null
        ? `${nameOf(active.id)} dropped. The order is unchanged.`
        : `${nameOf(active.id)} dropped at position ${positionOf(over.id)} of ${groups.length}.`,
    onDragCancel: ({ active }) =>
      `Moving ${nameOf(active.id)} was cancelled. The order is unchanged.`
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(false)
    if (over === null || active.id === over.id) return
    const ids = workspace.projects.map((entry) => entry.project.projectId)
    const from = ids.indexOf(active.id as ProjectId)
    const to = ids.indexOf(over.id as ProjectId)
    if (from === -1 || to === -1) return
    setDragOrder({ workspace, ids: arrayMove(ids, from, to) })
    actions.moveProject(ids[from], to)
  }

  const selection =
    storedSelection !== null &&
    storedSelection.filters === filters &&
    storedSelection.iconMode === iconMode
      ? storedSelection
      : null
  const groupRows = (projectId: ProjectId): ReadonlyArray<OverviewRow> =>
    groups.find((group) => group.project.projectId === projectId)?.rows ?? []
  const selectionIn = (projectId: ProjectId): ReadonlyArray<PaneId> => {
    if (selection === null || selection.projectId !== projectId) return []
    const shown = new Set(groupRows(projectId).map((row) => row.paneId))
    return selection.paneIds.filter((paneId) => shown.has(paneId))
  }
  const select = (projectId: ProjectId, paneIds: ReadonlyArray<PaneId>, anchor: PaneId | null) => {
    Effect.runFork(Effect.logDebug('Selected threads', { projectId, count: paneIds.length }))
    setSelection({ projectId, paneIds, anchor, filters, iconMode })
  }

  const selectClick = (projectId: ProjectId, paneId: PaneId, click: SelectClick) => {
    const current = selectionIn(projectId)
    const rows = groupRows(projectId)
    const anchor = selection?.projectId === projectId ? selection.anchor : null
    switch (click) {
      case 'plain':
        select(projectId, [], paneId)
        return
      case 'toggle':
        select(
          projectId,
          current.includes(paneId) ? current.filter((id) => id !== paneId) : [...current, paneId],
          paneId
        )
        return
      case 'range': {
        const range = selectionRange(rows, anchor, paneId)
        const kept = anchor !== null && range.includes(anchor) ? anchor : paneId
        select(projectId, range.filter(notRetiring), kept)
        return
      }
    }
  }

  const selectAll = (projectId: ProjectId) =>
    select(
      projectId,
      groupRows(projectId)
        .map((row) => row.paneId)
        .filter(notRetiring),
      selection?.projectId === projectId ? selection.anchor : null
    )

  const toggle = (projectId: ProjectId) => {
    if (selection?.projectId === projectId) setSelection(null)
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  const tabOfPane = (paneId: PaneId) => Result.getOrUndefined(tabOf(workspace, paneId))?.tab

  const retire = (paneId: PaneId, retirement: Retirement) => {
    const tab = tabOfPane(paneId)
    if (retirement === 'delete') {
      setDeleting(paneId)
      return
    }
    if (tab !== undefined) {
      retireInBackground(retirementTargetOf(tab), 'archive')
    }
  }

  const addProject = () => {
    setNotice(null)
    actions.registerProject().then(
      (refusal) => setNotice(refusal == null ? null : REGISTER_PROJECT_REFUSAL_TEXT[refusal._tag]),
      () => setNotice('The project could not be added. Try again.')
    )
  }

  const onListKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (dragging || renaming !== null || listRef.current === null) return
    const current = (event.target as HTMLElement).closest<HTMLElement>('[data-nav]')?.dataset.nav
    if (current === undefined) return
    const index = targets.findIndex((target) => navKey(target) === current)
    const target = targets[index]
    if (target === undefined) return
    const move = (offset: number) => {
      const next = targets[index + offset]
      if (next !== undefined) focusNav(listRef.current as HTMLElement, navKey(next))
    }
    switch (event.key) {
      case 'Escape':
        if (selection !== null && selection.paneIds.length > 0) {
          event.preventDefault()
          setSelection(null)
        }
        break
      case 'ArrowDown':
        event.preventDefault()
        move(1)
        break
      case 'ArrowUp':
        event.preventDefault()
        move(-1)
        break
      case 'ArrowRight':
        if (target._tag === 'HeaderTarget' && effectiveCollapsed.has(target.projectId)) {
          event.preventDefault()
          toggle(target.projectId)
        }
        break
      case 'ArrowLeft': {
        event.preventDefault()
        if (target._tag === 'HeaderTarget') {
          if (!effectiveCollapsed.has(target.projectId) && !narrowing) toggle(target.projectId)
          break
        }
        const header = targets
          .slice(0, index)
          .reverse()
          .find((candidate) => candidate._tag === 'HeaderTarget')
        if (header !== undefined) focusNav(listRef.current, navKey(header))
        break
      }
    }
  }

  const currentStop =
    tabStop !== null && targets.some((target) => navKey(target) === tabStop)
      ? tabStop
      : targets[0] === undefined
        ? null
        : navKey(targets[0])

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && filters.query !== '') {
      event.preventDefault()
      setFilters({ ...filters, query: '' })
      return
    }
    if (listRef.current === null) return
    if (event.key === 'ArrowDown' && targets[0] !== undefined) {
      event.preventDefault()
      focusNav(listRef.current, navKey(targets[0]))
    }
    const firstRow = targets.find((target) => target._tag === 'RowTarget')
    if (event.key === 'Enter' && filters.query.trim() !== '' && firstRow !== undefined) {
      event.preventDefault()
      if (retirementOf(firstRow.paneId) === null) actions.selectTab(firstRow.paneId)
      focusNav(listRef.current, navKey(firstRow))
    }
  }

  const importingProject =
    importing === null
      ? undefined
      : workspace.projects.find((entry) => entry.project.projectId === importing)?.project
  const removingEntry =
    removing === null
      ? undefined
      : workspace.projects.find((entry) => entry.project.projectId === removing)
  const deletingTab = deleting === null ? undefined : tabOfPane(deleting)
  const bulkTabs =
    bulk === null
      ? []
      : bulk.paneIds.flatMap((paneId) => {
          const tab = tabOfPane(paneId)
          return tab !== undefined && !tab.archived && notRetiring(paneId) ? [tab] : []
        })
  const bulkShown = new Set(bulk === null ? [] : groupRows(bulk.projectId).map((row) => row.paneId))
  const bulkHidden = narrowing
    ? bulkTabs.filter((tab) => !bulkShown.has(tab.config.paneId)).length
    : 0
  const shownGroups = iconMode ? groups.filter((group) => group.rows.length > 0) : groups

  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="pt-0">
          <div className="titlebar-drag flex h-8 items-center px-2 text-sm font-semibold tracking-tight text-foreground select-none">
            {!iconMode && 'dia'}
          </div>
          {!iconMode && (
            <>
              <div className="flex items-center gap-1">
                <div className="relative min-w-0 flex-1">
                  <SearchIcon
                    aria-hidden
                    className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <SidebarInput
                    ref={searchRef}
                    type="search"
                    aria-label="Search threads and projects"
                    placeholder="Search"
                    value={filters.query}
                    onChange={(event) => setFilters({ ...filters, query: event.target.value })}
                    onKeyDown={onSearchKeyDown}
                    className="pr-12 pl-7 text-sm [&::-webkit-search-cancel-button]:hidden"
                  />
                  <span className="absolute top-1/2 right-2 -translate-y-1/2">
                    <Kbd>{format(SEARCH_THREADS)}</Kbd>
                  </span>
                </div>
                <FilterPopover
                  filters={filters}
                  counts={statusCounts(workspace, summaries)}
                  onChange={setFilters}
                />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Add project"
                        onClick={addProject}
                      >
                        <FolderPlusIcon />
                      </Button>
                    }
                  />
                  <TooltipContent>Add project</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="New thread"
                        onClick={() => actions.newThread()}
                      >
                        <SquarePenIcon />
                      </Button>
                    }
                  />
                  <TooltipContent>
                    New thread <Kbd>{format(NEW_THREAD)}</Kbd>
                  </TooltipContent>
                </Tooltip>
              </div>
              {notice !== null && (
                <p role="status" className="text-xs text-destructive">
                  {notice}
                </p>
              )}
            </>
          )}
        </SidebarHeader>

        <SidebarContent className="group-data-[collapsible=icon]:overflow-x-hidden group-data-[collapsible=icon]:overflow-y-auto">
          <nav
            ref={listRef}
            aria-label="Projects and threads"
            className="contents"
            onKeyDown={onListKeyDown}
            onFocus={(event) => {
              const key = event.target.closest<HTMLElement>('[data-nav]')?.dataset.nav
              if (key !== undefined) setTabStop(key)
            }}
          >
            {!narrowing && (
              <MetaGroup
                sources={metaSources}
                rows={metaRows}
                visibleTab={workspace.visibleTab}
                renaming={renaming}
                tabStop={currentStop}
                onRename={setRenaming}
                onRetire={retire}
              />
            )}
            {!narrowing && <PagesGroup />}
            {!narrowing && <SectionsGroup iconMode={iconMode} />}
            {!narrowing && <DraftsGroup />}
            {!iconMode && <ThreadsCaption />}
            {userProjects(workspace).length === 0 ? (
              !iconMode && <NoProjects onAdd={addProject} />
            ) : groups.length === 0 ? (
              narrowing && hasOpenThread(workspace) ? (
                <NoMatches filters={filters} onClear={() => setFilters(NO_FILTERS)} />
              ) : (
                !iconMode && <NoOpenThreads />
              )
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToVerticalAxis]}
                accessibility={{
                  announcements,
                  screenReaderInstructions: {
                    draggable:
                      'To move a project, press Space. Press the up and down arrow keys to move it, Space to drop it, or Escape to cancel.'
                  }
                }}
                onDragStart={() => setDragging(true)}
                onDragCancel={() => setDragging(false)}
                onDragEnd={onDragEnd}
              >
                <SortableContext
                  items={groups.map((group) => group.project.projectId)}
                  strategy={verticalListSortingStrategy}
                >
                  {shownGroups.map((group) => (
                    <Fragment key={group.project.projectId}>
                      {iconMode && <SidebarSeparator />}
                      <ProjectGroup
                        group={group}
                        open={!effectiveCollapsed.has(group.project.projectId)}
                        narrowing={narrowing}
                        dragging={dragging}
                        iconMode={iconMode}
                        visibleTab={workspace.visibleTab}
                        renaming={renaming}
                        tabStop={currentStop}
                        onToggle={() => toggle(group.project.projectId)}
                        onRename={setRenaming}
                        onRetire={retire}
                        onImport={() => setImporting(group.project.projectId)}
                        onRemove={() => setRemoving(group.project.projectId)}
                        selection={selectionIn(group.project.projectId)}
                        onSelectClick={(paneId, click) =>
                          selectClick(group.project.projectId, paneId, click)
                        }
                        onSelectAll={() => selectAll(group.project.projectId)}
                        archivableCount={archivablePanes(workspace, group.project.projectId).length}
                        onArchiveSelection={() =>
                          setBulk({
                            projectId: group.project.projectId,
                            paneIds: selectionIn(group.project.projectId)
                          })
                        }
                        onArchiveAll={() =>
                          setBulk({
                            projectId: group.project.projectId,
                            paneIds: archivablePanes(workspace, group.project.projectId)
                          })
                        }
                      />
                    </Fragment>
                  ))}
                </SortableContext>
              </DndContext>
            )}
          </nav>
        </SidebarContent>
        <SidebarRail className="titlebar-no-drag" />
      </Sidebar>

      {importingProject !== undefined && (
        <ImportSessionsDialog
          key={importingProject.projectId}
          project={importingProject}
          onClose={() => setImporting(null)}
        />
      )}
      {removingEntry !== undefined && (
        <RemoveProjectDialog
          key={removingEntry.project.projectId}
          entry={removingEntry}
          onClose={() => setRemoving(null)}
        />
      )}
      {Arr.isReadonlyArrayNonEmpty(bulkTabs) && (
        <BulkArchiveDialog
          tabs={bulkTabs}
          hidden={bulkHidden}
          onConfirmed={() => setSelection(null)}
          onClose={() => setBulk(null)}
        />
      )}
      {deletingTab !== undefined && (
        <RetireThreadDialog
          key={deletingTab.config.paneId}
          tab={deletingTab}
          onClose={() => setDeleting(null)}
        />
      )}
      <ArchiveFailureDialog />
    </>
  )
}
