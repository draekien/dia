import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  List,
  type ListInstance,
  ListRow,
  ListRowAction,
  ListRowFact,
  ListRowLink,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useListKeyboard,
  useListRow
} from '@dia/renderer-plugin'
import {
  type AvailablePlugin,
  type ClaudePluginInventory,
  DecidingScope,
  Install,
  type InstalledPlugin,
  OnlyMeInProject,
  type Scope,
  SetEnabled,
  type Target,
  targetFor,
  Uninstall,
  Update
} from '@dia-plugin/dia-claude-code/calls'
import { EllipsisIcon } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { ChangeStatus } from './change-status'
import { type Confirmation, ConfirmDialog } from './confirm-dialog'
import {
  type PluginChange,
  useAvailable,
  useInventory,
  usePluginChange
} from './hooks/use-claude-plugins'
import { useOpenOptions } from './hooks/use-plugin-options'
import { useSelectedDirectory } from './hooks/use-selected-project'
import { ReadFailure, ReadPending } from './read-status'
import { RowDetail, RowName } from './row-parts'
import { ProjectPicker } from './selected-project'

const BROWSE_LIMIT = 100

const FACT = 'wrap-anywhere text-xs text-muted-foreground tabular-nums'

const INSTALL_LABELS: Record<Scope, string> = {
  user: 'Install for me in every project (user)',
  project: 'Install for everyone on this project (project)',
  local: 'Install for me in this project (local)'
}

const installTargets = (directory: string | undefined): ReadonlyArray<readonly [Scope, Target]> =>
  (['user', 'project', 'local'] as const).flatMap((scope) => {
    const target = targetFor(scope, directory)
    return target === undefined ? [] : [[scope, target] as const]
  })

function InstalledRow({
  list,
  plugin,
  directory,
  change,
  confirm
}: {
  readonly list: ListInstance
  readonly plugin: InstalledPlugin
  readonly directory: string | undefined
  readonly change: PluginChange
  readonly confirm: (confirmation: Confirmation) => void
}) {
  const row = useListRow(list, plugin.id)
  const busy = change.state._tag === 'Running'
  const openOptions = useOpenOptions()
  const managed = plugin.scopes.some(({ scope }) => scope === 'managed')
  const writable = plugin.scopes.flatMap(({ scope }) => {
    if (scope === 'managed') return []
    const target = targetFor(scope, directory)
    return target === undefined ? [] : [{ scope, target }]
  })
  const elsewhere = installTargets(directory).filter(
    ([scope]) => !plugin.scopes.some((installed) => installed.scope === scope)
  )

  return (
    <ListRow {...row.rowProps} className="flex-wrap">
      <ListRowLink {...row.linkProps} render={<div />} className="py-1.5">
        <RowName>{plugin.name}</RowName>
        <ListRowFact className={FACT}>{plugin.marketplace}</ListRowFact>
        <ListRowFact className={FACT}>
          {plugin.scopes.map(({ scope, version }) => `${scope} ${version}`).join(', ')}
        </ListRowFact>
      </ListRowLink>
      <Switch
        className="ms-related"
        tabIndex={-1}
        data-list-row-action={busy || managed ? undefined : ''}
        aria-label={`Enable ${plugin.name}`}
        checked={plugin.enabled}
        disabled={busy || managed}
        onCheckedChange={(enabled) =>
          change.run(
            SetEnabled.make({
              plugin: plugin.id,
              enabled,
              where: DecidingScope.make(directory === undefined ? {} : { directory })
            })
          )
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger disabled={busy} render={<ListRowAction label="More actions" />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => openOptions({ plugin: plugin.id, directory })}>
              Options
            </DropdownMenuItem>
            {directory === undefined || managed ? null : (
              <DropdownMenuItem
                onClick={() =>
                  change.run(
                    SetEnabled.make({
                      plugin: plugin.id,
                      enabled: !plugin.enabled,
                      where: OnlyMeInProject.make({ directory })
                    })
                  )
                }
              >
                {plugin.enabled ? 'Disable' : 'Enable'} only for me in this project
              </DropdownMenuItem>
            )}
            {elsewhere.map(([scope, target]) => (
              <DropdownMenuItem
                key={scope}
                onClick={() => change.run(Install.make({ plugin: plugin.id, target }))}
              >
                {INSTALL_LABELS[scope]}
              </DropdownMenuItem>
            ))}
            {writable.map(({ scope, target }) => (
              <DropdownMenuItem
                key={`update-${scope}`}
                onClick={() => change.run(Update.make({ plugin: plugin.id, target }))}
              >
                Update ({scope})
              </DropdownMenuItem>
            ))}
            {writable.map(({ scope, target }) => (
              <DropdownMenuItem
                key={`uninstall-${scope}`}
                variant="destructive"
                onClick={() =>
                  confirm({
                    title: `Uninstall ${plugin.name}?`,
                    description: `This removes ${plugin.id} from the ${scope} scope. If no other scope has it, its saved data is deleted.`,
                    action: 'Uninstall',
                    confirm: () => change.run(Uninstall.make({ plugin: plugin.id, target }))
                  })
                }
              >
                Uninstall ({scope})
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {plugin.errors.length === 0 ? null : (
        <RowDetail>
          {plugin.errors.map((error) => (
            <p key={error} className="text-xs break-words text-destructive">
              {error}
            </p>
          ))}
        </RowDetail>
      )}
    </ListRow>
  )
}

function AvailableRow({
  list,
  plugin,
  installed,
  directory,
  change
}: {
  readonly list: ListInstance
  readonly plugin: AvailablePlugin
  readonly installed: InstalledPlugin | undefined
  readonly directory: string | undefined
  readonly change: PluginChange
}) {
  const row = useListRow(list, plugin.id)
  return (
    <ListRow {...row.rowProps} className="flex-wrap">
      <ListRowLink {...row.linkProps} render={<div />} className="py-1.5">
        <RowName>{plugin.name}</RowName>
        <ListRowFact className={FACT}>{plugin.marketplace}</ListRowFact>
        {installed === undefined ? null : (
          <ListRowFact className={FACT}>
            Installed ({installed.scopes.map(({ scope }) => scope).join(', ')})
          </ListRowFact>
        )}
      </ListRowLink>
      {installed === undefined ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="sm"
                variant="outline"
                className="ms-related"
                tabIndex={-1}
                data-list-row-action=""
                disabled={change.state._tag === 'Running'}
                aria-label={`Install ${plugin.name}`}
              />
            }
          >
            Install
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto">
            <DropdownMenuGroup>
              {installTargets(directory).map(([scope, target]) => (
                <DropdownMenuItem
                  key={scope}
                  onClick={() => change.run(Install.make({ plugin: plugin.id, target }))}
                >
                  {INSTALL_LABELS[scope]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {plugin.description === undefined ? null : (
        <RowDetail>
          <p className="line-clamp-2 text-xs break-words text-muted-foreground">
            {plugin.description}
          </p>
        </RowDetail>
      )}
    </ListRow>
  )
}

function Browse({
  offered,
  inventory,
  directory,
  change
}: {
  readonly offered: ReadonlyArray<AvailablePlugin>
  readonly inventory: ClaudePluginInventory
  readonly directory: string | undefined
  readonly change: PluginChange
}) {
  const list = useListKeyboard()
  const [query, setQuery] = useState('')
  const search = useDeferredValue(query.trim().toLowerCase())
  const sorted = useMemo(
    () =>
      offered
        .map((plugin) => ({
          plugin,
          text: `${plugin.name}\n${plugin.marketplace}\n${plugin.description ?? ''}`.toLowerCase()
        }))
        .sort((left, right) => left.plugin.name.localeCompare(right.plugin.name)),
    [offered]
  )
  const matches = useMemo(
    () => sorted.filter(({ text }) => text.includes(search)),
    [sorted, search]
  )
  const installed = useMemo(
    () => new Map(inventory.installed.map((plugin) => [plugin.id, plugin])),
    [inventory.installed]
  )

  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        aria-label="Search plugins"
        placeholder="Search by name, description or marketplace"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p className="text-xs text-muted-foreground tabular-nums">
        {matches.length > BROWSE_LIMIT
          ? `Showing ${BROWSE_LIMIT} of ${matches.length} plugins. Search to narrow the list.`
          : `${matches.length} ${matches.length === 1 ? 'plugin' : 'plugins'}`}
      </p>
      <List {...list.getListProps()} aria-label="Available plugins">
        {matches.slice(0, BROWSE_LIMIT).map(({ plugin }) => (
          <AvailableRow
            key={plugin.id}
            list={list}
            plugin={plugin}
            installed={installed.get(plugin.id)}
            directory={directory}
            change={change}
          />
        ))}
      </List>
    </div>
  )
}

function BrowseView({
  inventory,
  directory,
  change
}: {
  readonly inventory: ClaudePluginInventory
  readonly directory: string | undefined
  readonly change: PluginChange
}) {
  const offered = useAvailable(directory)

  return (
    <div className="flex flex-col gap-2">
      <ReadFailure read={offered} />
      <div role="status" className="text-xs empty:hidden">
        {offered.loading ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            Listing what the marketplaces offer. This can take a while.
          </p>
        ) : null}
      </div>
      {offered.value === undefined ? null : (
        <Browse
          offered={offered.value}
          inventory={inventory}
          directory={directory}
          change={change}
        />
      )}
    </div>
  )
}

/**
 * The Plugins tab of the Claude Code adapter: the installed plugins with their enable switches and
 * actions, and a search of everything the configured marketplaces offer.
 */
export function ClaudeCodePlugins() {
  const directory = useSelectedDirectory()
  const read = useInventory(directory)
  const inventory = read.value
  const change = usePluginChange()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const list = useListKeyboard()

  return (
    <div className="flex flex-col gap-4">
      <ProjectPicker />
      <ChangeStatus change={change} />
      <ReadFailure read={read} />
      <ReadPending read={read} />
      {inventory === undefined ? null : (
        <Tabs defaultValue="installed">
          <TabsList>
            <TabsTrigger value="installed">Installed</TabsTrigger>
            <TabsTrigger value="browse">Browse</TabsTrigger>
          </TabsList>
          <TabsContent value="installed">
            {inventory.installed.length === 0 ? (
              <p className="py-3 text-xs text-muted-foreground">
                No plugins are installed here. Choose Browse to install one.
              </p>
            ) : (
              <List {...list.getListProps()} aria-label="Installed plugins">
                {inventory.installed.map((plugin) => (
                  <InstalledRow
                    key={plugin.id}
                    list={list}
                    plugin={plugin}
                    directory={directory}
                    change={change}
                    confirm={setConfirmation}
                  />
                ))}
              </List>
            )}
          </TabsContent>
          <TabsContent value="browse">
            <BrowseView inventory={inventory} directory={directory} change={change} />
          </TabsContent>
        </Tabs>
      )}
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(undefined)} />
    </div>
  )
}
