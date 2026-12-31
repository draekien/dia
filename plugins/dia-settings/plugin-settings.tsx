import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EntryLabelContent,
  formatWhen,
  List,
  type ListInstance,
  ListRow,
  ListRowAction,
  ListRowFact,
  ListRowLink,
  ListRowLoading,
  ListRowMedia,
  ListRowName,
  ListRowSubject,
  PluginBoundary,
  Skeleton,
  type SlotContribution,
  Status,
  StatusMedia,
  StatusName,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useList,
  useListKeyboard,
  useListRow,
  useSlotContributions
} from '@dia/renderer-plugin'
import type { ActivityInfoJson } from '@shared/ipc/contract'
import {
  formatMegabytes,
  PLUGIN_MEMORY_LIMIT,
  type PluginInfo,
  type PluginStatus
} from '@shared/plugin/manifest'
import { ByteSize, Effect } from 'effect'
import { ChevronRightIcon, EllipsisIcon, PlayIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useActivities } from './hooks/use-activities'
import { type OverrideRejection, usePlugins } from './hooks/use-plugins'
import { PluginPageActionsSlot } from './slots'
import { pluginStatusLabel } from './ui'

const limitBytes = ByteSize.toNumberUnsafe(PLUGIN_MEMORY_LIMIT)

const STATUS_FILL = {
  Unloaded: 'none',
  Loading: 'half',
  Loaded: 'full',
  Failed: 'full',
  Waiting: 'none',
  RestartRequired: 'half'
} as const satisfies Record<PluginStatus['_tag'], 'none' | 'half' | 'full'>

const statusDetail = (status: PluginStatus): string | undefined => {
  switch (status._tag) {
    case 'Loaded':
      return status.reloadError
    case 'Failed':
    case 'RestartRequired':
      return status.message
    default:
      return undefined
  }
}

const needsAttention = (
  { name, status }: PluginInfo,
  rejection: OverrideRejection | undefined
): boolean =>
  rejection?.name === name ||
  status._tag === 'Failed' ||
  status._tag === 'RestartRequired' ||
  (status._tag === 'Loaded' && status.reloadError !== undefined)

const activityLabel = ({ status }: ActivityInfoJson): string => {
  if (status._tag === 'Running') return 'Running…'
  const next = formatWhen(status.nextRunAt)
  switch (status.lastRun?._tag) {
    case undefined:
      return `Not run yet, due ${next}`
    case 'RunSucceeded':
      return `Ran ${formatWhen(status.lastRun.at)}, next ${next}`
    case 'RunFailed':
      return `Failed ${formatWhen(status.lastRun.at)}, retries ${next}`
  }
}

const activityKey = (activity: ActivityInfoJson): string => `${activity.plugin}/${activity.id}`

const runOutcome = (activity: ActivityInfoJson): string =>
  activity.status.lastRun?._tag === 'RunFailed'
    ? `${activity.label} failed`
    : `${activity.label} finished`

function useActivityAnnouncement(activities: ReadonlyArray<ActivityInfoJson> | undefined): string {
  const [announcement, setAnnouncement] = useState('')
  const previous = useRef(new Map<string, ActivityInfoJson['status']['_tag']>())

  useEffect(() => {
    if (activities === undefined) return
    for (const activity of activities) {
      const before = previous.current.get(activityKey(activity))
      const now = activity.status._tag
      if (before === 'Scheduled' && now === 'Running') setAnnouncement(`${activity.label} running`)
      if (before === 'Running' && now === 'Scheduled') setAnnouncement(runOutcome(activity))
    }
    previous.current = new Map(
      activities.map((activity) => [activityKey(activity), activity.status._tag])
    )
  }, [activities])

  return announcement
}

interface ActivityRowProps {
  readonly list: ListInstance
  readonly activity: ActivityInfoJson
  readonly onRun: () => void
}

function ActivityRow({ list, activity, onRun }: ActivityRowProps) {
  const row = useListRow(list, activityKey(activity))
  const running = activity.status._tag === 'Running'
  const lastRun = activity.status.lastRun

  return (
    <ListRow {...row.rowProps} data-activity={activity.id} className="flex-wrap">
      <ListRowLink {...row.linkProps} render={<div />}>
        <ListRowSubject>
          <ListRowName className="font-normal text-foreground">{activity.label}</ListRowName>
        </ListRowSubject>
        <ListRowFact className="text-xs text-muted-foreground tabular-nums">
          {activityLabel(activity)}
        </ListRowFact>
      </ListRowLink>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Run ${activity.label} for ${activity.plugin}`}
        loading={running}
        onClick={onRun}
      >
        <PlayIcon data-icon="inline-start" />
        Run now
      </Button>
      {lastRun?._tag === 'RunFailed' ? (
        <p className="basis-full max-h-32 overflow-y-auto px-1 pb-2 font-mono text-xs break-words whitespace-pre-wrap text-foreground">
          {lastRun.message}
        </p>
      ) : null}
    </ListRow>
  )
}

const isListed = (plugin: PluginInfo, { _tag, state }: SlotContribution): boolean =>
  plugin.origin !== 'default' || _tag !== 'Fill' || ('hides' in state && state.hides !== undefined)

function Literal({ children }: { readonly children: string }) {
  return <span className="font-mono">{children}</span>
}

function ContributionText({ contribution }: { readonly contribution: SlotContribution }) {
  const { state } = contribution
  if (contribution._tag === 'Change') {
    const { list, entry } = contribution
    const target = <Literal>{`${list} › ${entry.plugin}/${entry.id}`}</Literal>
    return state._tag === 'Failed' ? (
      <>
        Failed to change {target}: <Literal>{state.message}</Literal>
      </>
    ) : (
      <>Changes {target}</>
    )
  }
  const slot = <Literal>{contribution.slot}</Literal>
  if (state._tag === 'Failed') {
    return (
      <>
        Failed to draw {slot}: <Literal>{state.message}</Literal>
      </>
    )
  }
  if (contribution._tag === 'Wrap') return <>Wraps {slot}</>
  if (contribution.state._tag === 'Behind') {
    return (
      <>
        Not drawn in {slot}, <Literal>{contribution.state.plugin}</Literal> is drawn instead
      </>
    )
  }
  if (contribution.state.hides !== undefined) {
    return (
      <>
        Replaces {slot} from <Literal>{contribution.state.hides}</Literal>
      </>
    )
  }
  return <>Fills {slot}</>
}

function PluginContributions({
  contributions
}: {
  readonly contributions: ReadonlyArray<SlotContribution>
}) {
  if (contributions.length === 0) return null
  return (
    <ul
      aria-label="Changes to the UI"
      className="flex flex-col gap-1 text-xs text-muted-foreground"
    >
      {contributions.map((contribution, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a plugin can make the same contribution twice, and a line has no state
        <li key={index} className="break-words">
          <ContributionText contribution={contribution} />
        </li>
      ))}
    </ul>
  )
}

interface PluginRowProps {
  readonly list: ListInstance
  readonly plugin: PluginInfo
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly activities: ReadonlyArray<ActivityInfoJson>
  readonly contributions: ReadonlyArray<SlotContribution>
  readonly onRunActivity: (id: string) => void
  readonly busy: boolean
  readonly rejection: OverrideRejection | undefined
  readonly onReload: () => void
  readonly onUnload: () => void
  readonly onChooseOverride: () => void
  readonly onClearOverride: () => void
}

function PluginRow({
  list,
  plugin,
  expanded,
  onToggle,
  activities,
  contributions,
  onRunActivity,
  busy,
  rejection,
  onReload,
  onUnload,
  onChooseOverride,
  onClearOverride
}: PluginRowProps) {
  const detail = statusDetail(plugin.status)
  const loading = plugin.status._tag === 'Loading'
  const unloaded = plugin.status._tag === 'Unloaded' || loading
  const disabled = busy || loading
  const overridden = plugin.origin === 'override'
  const detailId = useId()
  const row = useListRow(list, plugin.name)
  const activityList = useListKeyboard()

  return (
    <ListRow {...row.rowProps} data-plugin={plugin.name} className="flex-wrap">
      <ListRowLink
        {...row.linkProps}
        render={<button type="button" />}
        className="text-left"
        aria-expanded={expanded}
        aria-controls={expanded ? detailId : undefined}
        onClick={onToggle}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn('size-3.5 shrink-0 text-muted-foreground', expanded && 'rotate-90')}
        />
        <ListRowSubject>
          <ListRowMedia>
            <Tooltip>
              <TooltipTrigger render={<span />}>
                <Status>
                  <StatusMedia
                    fill={STATUS_FILL[plugin.status._tag]}
                    className={plugin.status._tag === 'Failed' ? 'text-destructive' : undefined}
                  />
                  <StatusName>{pluginStatusLabel(plugin.status)}</StatusName>
                </Status>
              </TooltipTrigger>
              <TooltipContent>{pluginStatusLabel(plugin.status)}</TooltipContent>
            </Tooltip>
          </ListRowMedia>
          <ListRowName className="text-foreground">{plugin.name}</ListRowName>
        </ListRowSubject>
      </ListRowLink>
      <ListRowAction
        label={unloaded ? 'Load' : 'Reload'}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={unloaded ? 'Load' : 'Reload'}
            loading={disabled}
          />
        }
        onClick={onReload}
      >
        <RefreshCwIcon />
      </ListRowAction>
      <DropdownMenu>
        <DropdownMenuTrigger render={<ListRowAction label="More actions" />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {unloaded ? null : (
              <DropdownMenuItem disabled={disabled} onClick={onUnload}>
                Unload
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={disabled} onClick={onChooseOverride}>
              Set folder…
            </DropdownMenuItem>
            {overridden ? (
              <DropdownMenuItem disabled={disabled} onClick={onClearOverride}>
                Use bundled
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {expanded ? (
        <div id={detailId} className="flex min-w-0 basis-full flex-col gap-1.5 pr-1 pb-3 pl-14.5">
          {detail === undefined ? null : (
            <p className="max-h-32 overflow-y-auto font-mono text-xs break-words whitespace-pre-wrap text-foreground">
              {detail}
            </p>
          )}
          {rejection === undefined ? null : (
            <p className="max-h-32 overflow-y-auto text-xs break-words text-foreground">
              Not applied:{' '}
              <span className="font-mono whitespace-pre-wrap">{rejection.message}</span>
            </p>
          )}
          <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">{overridden ? 'Folder' : 'Bundled'}</span>
            <span className="min-w-0 font-mono break-all" title={plugin.root}>
              {plugin.root}
            </span>
          </p>
          {loading ? <Skeleton className="h-3 w-40" /> : null}
          {plugin.memoryBytes > 0 ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Memory {formatMegabytes(plugin.memoryBytes)} of {formatMegabytes(limitBytes)}
            </p>
          ) : null}
          <PluginContributions contributions={contributions} />
          {activities.length === 0 ? null : (
            <List
              {...activityList.getListProps()}
              className="mt-1 border-t pt-2"
              aria-label={`Background activities of ${plugin.name}`}
            >
              {activities.map((activity) => (
                <ActivityRow
                  key={activity.id}
                  list={activityList}
                  activity={activity}
                  onRun={() => onRunActivity(activity.id)}
                />
              ))}
            </List>
          )}
        </div>
      ) : null}
    </ListRow>
  )
}

function PluginPageActions() {
  const actions = useList(PluginPageActionsSlot)
  if (actions.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 px-4 pb-3">
      {actions.map((action) => (
        <PluginBoundary
          key={`${action.key.plugin}.${action.key.id}`}
          plugin={action.key.plugin}
          at={PluginPageActionsSlot.name}
          resetKey={action}
        >
          <Button variant="outline" onClick={action.run}>
            <action.icon data-icon="inline-start" />
            <EntryLabelContent at={PluginPageActionsSlot.name} entry={action} />
          </Button>
        </PluginBoundary>
      ))}
    </div>
  )
}

const attentionFirst = (
  plugins: ReadonlyArray<PluginInfo>,
  rejection: OverrideRejection | undefined
): ReadonlyArray<PluginInfo> =>
  [...plugins].sort(
    (a, b) => Number(needsAttention(b, rejection)) - Number(needsAttention(a, rejection))
  )

const SKELETON_ROWS = ['first', 'second', 'third']

function PluginListSkeleton() {
  return (
    <List aria-busy="true" aria-label="Loading plugins">
      {SKELETON_ROWS.map((row) => (
        <ListRowLoading key={row}>
          <ListRowSubject>
            <ListRowName />
          </ListRowSubject>
          <ListRowFact />
        </ListRowLoading>
      ))}
    </List>
  )
}

/**
 * The plugin list: one line per plugin with its state and a reload button, and a menu to unload
 * it and to point it at a folder on disk or back at the bundled copy. Expanding a row shows the
 * folder it loads from, the reason for its last failed load or reload, and its memory use against
 * the limit, and what it fills, wraps or changes in the UI; a plugin dia ships lists a fill only
 * when it hides another plugin's. Plugins that failed, need a restart, or had a folder refused are listed first and
 * expanded. Render it inside a scrolling container; it sizes to its content. Each
 * `PluginPageActionsSlot` entry shows as a button above the list.
 */
export function PluginSettings() {
  const { plugins, pending, rejection, reload, unload, chooseOverride, clearOverride } =
    usePlugins()
  const { activities, run } = useActivities()
  const contributions = useSlotContributions()
  const announcement = useActivityAnnouncement(activities)
  const list = useListKeyboard()
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const rows = plugins === undefined ? undefined : attentionFirst(plugins, rejection)
  const isExpanded = (plugin: PluginInfo) =>
    toggled.get(plugin.name) ?? needsAttention(plugin, rejection)
  const toggle = (plugin: PluginInfo) => {
    const expanded = !isExpanded(plugin)
    setToggled((current) => new Map(current).set(plugin.name, expanded))
    Effect.runFork(Effect.logDebug('Plugin row toggled', { plugin: plugin.name, expanded }))
  }

  return (
    <div className="pt-3">
      <PluginPageActions />
      {rows === undefined ? (
        <PluginListSkeleton />
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No plugins found.</p>
      ) : (
        <List {...list.getListProps()} aria-label="Plugins">
          {rows.map((plugin) => (
            <PluginRow
              key={plugin.name}
              list={list}
              plugin={plugin}
              expanded={isExpanded(plugin)}
              onToggle={() => toggle(plugin)}
              activities={activities?.filter((activity) => activity.plugin === plugin.name) ?? []}
              contributions={contributions.filter(
                (each) => each.plugin === plugin.name && isListed(plugin, each)
              )}
              onRunActivity={(id) => run(plugin.name, id)}
              busy={pending.has(plugin.name)}
              rejection={rejection?.name === plugin.name ? rejection : undefined}
              onReload={() => void reload(plugin.name)}
              onUnload={() => void unload(plugin.name)}
              onChooseOverride={() => void chooseOverride(plugin.name)}
              onClearOverride={() => void clearOverride(plugin.name)}
            />
          ))}
        </List>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
