import type { PaneId, Project } from '@dia/plugin'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  PluginBoundary,
  tabOf,
  useList,
  useView,
  useWorkspace,
  WindowStatus,
  WorktreeChip
} from '@dia/renderer-plugin'
import { Result } from 'effect'
import { useMemo } from 'react'
import { FailedEntry } from './failed-entry'
import { type HeaderAction, HeaderActionsSlot, WindowStatusSlot } from './slots'

function Crumbs({ project, page }: { readonly project?: Project; readonly page: string }) {
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {project !== undefined && (
          <>
            <BreadcrumbItem className="min-w-0">
              <span className="truncate">{project.displayName}</span>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
          </>
        )}
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbPage className="truncate font-medium">{page}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

function HeaderButton({
  plugin,
  component: Action,
  paneId
}: {
  readonly plugin: string
  readonly component: HeaderAction['component']
  readonly paneId: PaneId | undefined
}) {
  const resetKey = useMemo(() => ({ Action, paneId }), [Action, paneId])
  return (
    <PluginBoundary
      plugin={plugin}
      at={HeaderActionsSlot.name}
      resetKey={resetKey}
      fallback={(_error, retry) => <FailedEntry plugin={plugin} onRetry={retry} />}
    >
      <Action paneId={paneId} />
    </PluginBoundary>
  )
}

function WindowStatusEntries() {
  return useList(WindowStatusSlot).map((entry) => (
    <PluginBoundary
      key={`${entry.key.plugin}/${entry.key.id}`}
      plugin={entry.key.plugin}
      at={WindowStatusSlot.name}
      resetKey={entry.component}
      fallback={(_error, retry) => <FailedEntry plugin={entry.key.plugin} onRetry={retry} />}
    >
      <entry.component />
    </PluginBoundary>
  ))
}

/**
 * The layout plugin's own content for `HeaderSlot`: a breadcrumb for the current view
 * (`project › thread` for a thread, plus the worktree branch for an archived one; only the thread
 * name when a plugin owns its project; `New thread` for the new-thread page; nothing for a page,
 * whose label the layout draws) followed, at the right end, by every entry of `HeaderActionsSlot`
 * and `WindowStatus` with every entry of `WindowStatusSlot` inside it. A plugin that fills the slot owns the status items.
 */
export function TabHeader() {
  const view = useView()
  const workspace = useWorkspace()
  const headerActions = useList(HeaderActionsSlot)
  const found =
    view?._tag === 'TabView' && workspace !== undefined ? tabOf(workspace, view.paneId) : undefined
  const tab = found !== undefined && Result.isSuccess(found) ? found.success : undefined

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {tab !== undefined && (
        <Crumbs
          project={tab.project.owner === undefined ? tab.project : undefined}
          page={tab.tab.name}
        />
      )}
      {tab?.tab.archived === true && tab.tab.config.worktree !== undefined && (
        <WorktreeChip worktree={tab.tab.config.worktree} />
      )}
      {view?._tag === 'NewThreadView' && <Crumbs page="New thread" />}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {headerActions.map((action) => (
          <HeaderButton
            key={`${action.key.plugin}/${action.key.id}`}
            plugin={action.key.plugin}
            component={action.component}
            paneId={tab?.tab.config.paneId}
          />
        ))}
        <WindowStatus>
          <WindowStatusEntries />
        </WindowStatus>
      </div>
    </div>
  )
}
