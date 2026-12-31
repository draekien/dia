import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  cn,
  EntryLabelContent,
  formatResetTime,
  SidebarMenuButton,
  SidebarMenuItem,
  Slot,
  useList,
  useProvided,
  useSidebar
} from '@dia/renderer-plugin'
import { permissionModeLabel } from '@dia-plugin/dia-agent-adapters/models'
import type { PermissionMode } from '@dia-plugin/dia-agent-adapters/session'
import { type RunSummary, subagentsRunningAfterTurn } from '@dia-plugin/dia-run-events/summaries'
import { WorkspaceUiKey, workspaceActionsOrAbsent } from '@dia-plugin/dia-workspace/ui'
import { AgentName } from '@dia-plugin/dia-workspace/workspace'
import type { ListEntry } from '@shared/plugin/list-slot'
import { Effect, Option, Schema } from 'effect'
import { useEffect, useRef, useState } from 'react'
import { RETIREMENT_COPY, type Retirement, useRetirement } from './background-retirement'
import { type OverviewRow, rowKey } from './overview'
import { type ThreadRowMenuEntry, ThreadRowMenuSlot, ThreadRowSlot } from './slots'
import { StatusIndicator, statusLabel } from './status-indicator'

const decodeName = Schema.decodeUnknownOption(AgentName)

const logRename = (message: string, annotations: Record<string, unknown>) =>
  Effect.runSync(Effect.logInfo(message, annotations))

const describeTarget = (target: EventTarget | null): string | null => {
  if (!(target instanceof Element)) return null
  const label = target.getAttribute('aria-label')
  return label === null
    ? target.tagName.toLowerCase()
    : `${target.tagName.toLowerCase()} "${label}"`
}

const isMac =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)

/**
 * How a click on a row changes the sidebar's selection: `toggle` adds or removes the row
 * (Cmd-click on macOS, Ctrl-click elsewhere), `range` selects from the anchor to the row
 * (Shift-click), and `plain` clears the selection and makes the row the anchor.
 */
export type SelectClick = 'toggle' | 'range' | 'plain'

const selectClickOf = (event: React.MouseEvent): SelectClick => {
  if (isMac ? event.metaKey : event.ctrlKey) return 'toggle'
  if (event.shiftKey) return 'range'
  return 'plain'
}

/**
 * The second line of a row: the reason for a row that needs input or failed, the resume or reset time
 * of a parked row (`nowMs` defaults to now), else the turn's
 * named state (such as a retry), else the count of subagents still running after the turn ended,
 * else the activity line. `mono` is true for a tool call, which is literal output.
 */
export const secondLine = (
  summary: RunSummary,
  // @effect-diagnostics-next-line globalDate:off -- the row reads the resume time against the wall clock; no Effect runtime exists in the renderer.
  nowMs: number = Date.now()
): { readonly text: string; readonly mono: boolean } => {
  switch (summary.status._tag) {
    case 'StatusNeedsInput':
    case 'StatusFailed':
      return { text: summary.status.reason, mono: false }
    case 'StatusParked':
      return {
        text: `${summary.status.resumedBy === 'dia' ? 'Resumes' : 'Resets'} ${formatResetTime(summary.status.until, nowMs)}`,
        mono: false
      }
  }
  if (summary.turnStatus !== undefined) return { text: summary.turnStatus, mono: false }
  const running = subagentsRunningAfterTurn(summary)
  if (running !== undefined) {
    return { text: `${running} ${running === 1 ? 'subagent' : 'subagents'} running`, mono: false }
  }
  switch (summary.activity._tag) {
    case 'Todo':
      return { text: summary.activity.text, mono: false }
    case 'ToolUse':
      return {
        text:
          summary.activity.target === null
            ? summary.activity.tool
            : `${summary.activity.tool} ${summary.activity.target}`,
        mono: true
      }
    case 'NoActivity':
      return { text: 'No activity yet', mono: false }
  }
}

/**
 * The words an overview row adds after the tab name for the tab's permission mode `mode`: the
 * mode's label for `bypassPermissions`, which runs tools without asking, and `null` for every other mode.
 */
export const modeMarker = (mode: PermissionMode): string | null =>
  mode === 'bypassPermissions' ? permissionModeLabel(mode) : null

function RenameField({ row, onDone }: { readonly row: OverviewRow; readonly onDone: () => void }) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const [value, setValue] = useState<string>(row.name)
  const field = useRef<HTMLInputElement>(null)
  const decoded = decodeName(value.trim())
  useEffect(() => {
    logRename('Opened the thread rename field', {
      paneId: row.paneId,
      focused: document.activeElement === field.current
    })
    return () => logRename('Unmounted the thread rename field', { paneId: row.paneId })
  }, [row.paneId])
  const close = (reason: 'blur' | 'enter' | 'escape') => {
    const renamed = reason !== 'escape' && Option.isSome(decoded) && decoded.value !== row.name
    if (renamed) actions.renameTab(row.paneId, decoded.value)
    logRename('Closed the thread rename field', { paneId: row.paneId, reason, renamed })
    onDone()
  }
  return (
    <input
      ref={field}
      // biome-ignore lint/a11y/noAutofocus: F2 and "Rename" move focus into the field they open
      autoFocus
      aria-label={`Rename ${row.name}`}
      aria-invalid={Option.isNone(decoded)}
      value={value}
      maxLength={64}
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => {
        logRename('The thread rename field lost focus', {
          paneId: row.paneId,
          relatedTarget: describeTarget(event.relatedTarget),
          windowFocused: document.hasFocus()
        })
        close('blur')
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter' && Option.isSome(decoded)) close('enter')
        if (event.key === 'Escape') close('escape')
      }}
      className="w-full min-w-0 rounded-sm border border-ring bg-card px-1 text-sm text-foreground outline-none aria-invalid:border-destructive"
    />
  )
}

interface AgentRowProps {
  readonly row: OverviewRow
  readonly projectName: string | null
  readonly selected: boolean
  readonly renaming: boolean
  readonly tabbable: boolean
  readonly onRename: (renaming: boolean) => void
  readonly onRetire: (retirement: Retirement) => void
  /** Whether the row is in the sidebar's multi-selection; distinct from `selected`, the visible thread. */
  readonly inSelection?: boolean
  /** Receives every click on the row; a row without it cannot be selected and a modifier click shows it. */
  readonly onSelectClick?: (click: SelectClick) => void
  /** Present while the row is in a selection of 2 or more: the size and how to archive them all. */
  readonly bulkArchive?: { readonly count: number; readonly onArchive: () => void }
}

/**
 * One agent in the overview: its status dot, name and second line. Clicking it or pressing
 * `Enter` shows the agent's tab; `F2` or the row menu renames it. The row menu also archives or deletes
 * the agent through `onRetire`; a row whose tab a plugin owns (`row.owned`) offers Delete but not
 * Archive, because Settings › Archived threads does not list owned tabs. While the agent is being archived or deleted, the row is muted, says
 * so on its second line, does not open, and its menu cannot archive or delete it. A `projectName` of
 * null leaves the project out of the tooltip and accessible name. With `onSelectClick`, a Cmd-click
 * (macOS) or Ctrl-click toggles the row in the selection and a Shift-click selects a range instead of
 * showing the thread; a row being retired ignores both. With `bulkArchive`, the row menu of a row not
 * being retired holds only `Archive N threads…`.
 */
export function ThreadRow({
  row,
  projectName,
  selected,
  renaming,
  tabbable,
  onRename,
  onRetire,
  inSelection = false,
  onSelectClick,
  bulkArchive
}: AgentRowProps) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const collapsed = useSidebar().state === 'collapsed'
  const retirement = useRetirement(row.paneId)
  const menuEntries = useList(ThreadRowMenuSlot)
  const line =
    retirement === null
      ? secondLine(row.summary)
      : { text: RETIREMENT_COPY[retirement].running, mono: false }
  const status = statusLabel(row.summary.status)
  const marker = modeMarker(row.permissionMode)
  const markerSuffix = marker === null ? '' : `, ${marker}`
  const place = projectName === null ? row.name : `${projectName} / ${row.name}`
  const selectedSuffix = inSelection ? ', selected' : ''
  const label = `${row.name}, ${status}. ${line.text}${markerSuffix}${selectedSuffix}`
  const summaryText = `${place}, ${status}, ${line.text}${markerSuffix}${selectedSuffix}`
  const show = () => {
    if (retirement === null) actions.selectTab(row.paneId)
  }
  const onClick = (event: React.MouseEvent) => {
    const click = onSelectClick === undefined ? 'plain' : selectClickOf(event)
    if (click === 'plain') {
      onSelectClick?.('plain')
      show()
      return
    }
    event.preventDefault()
    if (retirement === null) onSelectClick?.(click)
  }
  const body = (name: React.ReactNode) => (
    <>
      <StatusIndicator status={row.summary.status} />
      <span className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
        {name}
        <span className={cn('truncate text-xs text-muted-foreground', line.mono && 'font-mono')}>
          {line.text}
        </span>
      </span>
    </>
  )
  const buttonClass = cn(
    'cursor-default group-data-[collapsible=icon]:justify-center',
    'data-[in-selection=true]:bg-sidebar-primary/5 data-[in-selection=true]:ring-1 data-[in-selection=true]:ring-sidebar-primary/50 data-[in-selection=true]:ring-inset'
  )
  if (renaming) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          render={<div data-nav={rowKey(row.paneId)} />}
          size="lg"
          isActive={selected}
          className={buttonClass}
        >
          {body(<RenameField row={row} onDone={() => onRename(false)} />)}
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }
  return (
    <SidebarMenuItem>
      <ContextMenu
        onOpenChange={(open, details) =>
          logRename('Changed the thread row menu', {
            paneId: row.paneId,
            open,
            reason: details.reason
          })
        }
      >
        <ContextMenuTrigger
          render={
            <SidebarMenuButton
              size="lg"
              isActive={selected}
              tooltip={summaryText}
              data-nav={rowKey(row.paneId)}
              tabIndex={tabbable ? 0 : -1}
              aria-label={collapsed ? summaryText : label}
              aria-current={selected ? 'page' : undefined}
              aria-disabled={retirement !== null || undefined}
              data-in-selection={inSelection || undefined}
              title={collapsed ? undefined : place}
              onClick={onClick}
              onKeyDown={(event) => {
                if (event.key === 'F2') {
                  event.preventDefault()
                  logRename('Pressed F2 on a thread row', { paneId: row.paneId })
                  onRename(true)
                }
              }}
              className={buttonClass}
            >
              <Slot of={ThreadRowSlot} props={{ paneId: row.paneId }}>
                {body(
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm text-foreground">{row.name}</span>
                    {marker !== null && (
                      <span className="ml-auto shrink-0 text-xs font-medium text-foreground">
                        {marker}
                      </span>
                    )}
                  </span>
                )}
              </Slot>
            </SidebarMenuButton>
          }
        />
        <ContextMenuContent className="w-48">
          {bulkArchive === undefined || retirement !== null ? (
            <SingleRowMenu
              row={row}
              retiring={retirement !== null}
              entries={menuEntries}
              onShow={show}
              onRename={() => {
                logRename('Chose Rename from the thread row menu', { paneId: row.paneId })
                onRename(true)
              }}
              onRetire={onRetire}
            />
          ) : (
            <ContextMenuGroup>
              <ContextMenuItem onClick={bulkArchive.onArchive}>
                {`Archive ${bulkArchive.count} threads…`}
              </ContextMenuItem>
            </ContextMenuGroup>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </SidebarMenuItem>
  )
}

interface SingleRowMenuProps {
  readonly row: OverviewRow
  readonly retiring: boolean
  readonly entries: ReadonlyArray<ListEntry<ThreadRowMenuEntry>>
  readonly onShow: () => void
  readonly onRename: () => void
  readonly onRetire: (retirement: Retirement) => void
}

function SingleRowMenu({ row, retiring, entries, onShow, onRename, onRetire }: SingleRowMenuProps) {
  return (
    <>
      <ContextMenuGroup>
        <ContextMenuItem onClick={onShow}>Show</ContextMenuItem>
        <ContextMenuItem onClick={onRename}>
          Rename
          <ContextMenuShortcut>F2</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuGroup>
      {entries.length > 0 && (
        <>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            {entries.map((entry) => (
              <ContextMenuItem
                key={`${entry.key.plugin}/${entry.key.id}`}
                onClick={() => entry.onSelect({ paneId: row.paneId })}
              >
                <EntryLabelContent at={ThreadRowMenuSlot.name} entry={entry} />
              </ContextMenuItem>
            ))}
          </ContextMenuGroup>
        </>
      )}
      {!retiring && (
        <>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            {!row.owned && (
              <ContextMenuItem onClick={() => onRetire('archive')}>Archive</ContextMenuItem>
            )}
            <ContextMenuItem variant="destructive" onClick={() => onRetire('delete')}>
              Delete…
            </ContextMenuItem>
          </ContextMenuGroup>
        </>
      )}
    </>
  )
}
