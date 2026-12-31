import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  PluginBoundary,
  PluginFailed,
  useList,
  useServiceAtom
} from '@dia/renderer-plugin'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { type PaneId, type Project, tabOf } from '@dia-plugin/dia-workspace/workspace'
import { Result } from 'effect'
import { type ComponentType, useMemo } from 'react'
import { BreadcrumbsSlot, HeaderActionsSlot, WindowStatusSlot } from './slots'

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

function PaneEntry<P extends PaneId | undefined>({
  plugin,
  at,
  component: Entry,
  paneId
}: {
  readonly plugin: string
  readonly at: string
  readonly component: ComponentType<{ readonly paneId: P }>
  readonly paneId: P
}) {
  const resetKey = useMemo(() => ({ Entry, paneId }), [Entry, paneId])
  return (
    <PluginBoundary
      plugin={plugin}
      at={at}
      resetKey={resetKey}
      fallback={(error, retry) => (
        <PluginFailed plugin={plugin} error={error} onRetry={retry} size="line" />
      )}
    >
      <Entry paneId={paneId} />
    </PluginBoundary>
  )
}

function BreadcrumbEntries({ paneId }: { readonly paneId: PaneId }) {
  return useList(BreadcrumbsSlot).map((entry) => (
    <PaneEntry
      key={`${entry.key.plugin}/${entry.key.id}`}
      plugin={entry.key.plugin}
      at={BreadcrumbsSlot.name}
      component={entry.component}
      paneId={paneId}
    />
  ))
}

function WindowStatusEntries() {
  return useList(WindowStatusSlot).map((entry) => (
    <PluginBoundary
      key={`${entry.key.plugin}/${entry.key.id}`}
      plugin={entry.key.plugin}
      at={WindowStatusSlot.name}
      resetKey={entry.component}
      fallback={(error, retry) => (
        <PluginFailed plugin={entry.key.plugin} error={error} onRetry={retry} size="line" />
      )}
    >
      <entry.component />
    </PluginBoundary>
  ))
}

/**
 * The layout plugin's own content for `HeaderSlot`: a breadcrumb for the current view
 * (`project › thread` for a thread; only the thread name when a plugin owns its project; `New thread` for the new-thread page; nothing for a page,
 * whose label the layout draws), every entry of `BreadcrumbsSlot` for a thread, and, at the right end, by every entry of `HeaderActionsSlot`
 * and every entry of `WindowStatusSlot`. A plugin that fills the slot owns the status items.
 */
export function TabHeader() {
  const view = useServiceAtom(WorkspaceUiKey, (ui) => ui.view, undefined)
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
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
      {tab !== undefined && <BreadcrumbEntries paneId={tab.tab.config.paneId} />}
      {view?._tag === 'NewThreadView' && <Crumbs page="New thread" />}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {headerActions.map((action) => (
          <PaneEntry
            key={`${action.key.plugin}/${action.key.id}`}
            plugin={action.key.plugin}
            at={HeaderActionsSlot.name}
            component={action.component}
            paneId={tab?.tab.config.paneId}
          />
        ))}
        <div className="flex items-center gap-2">
          <WindowStatusEntries />
        </div>
      </div>
    </div>
  )
}
