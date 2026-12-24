import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Skeleton,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@dia/renderer-plugin'
import type {
  AvailablePlugin,
  ClaudePluginInventory,
  InstalledPlugin,
  Scope,
  Target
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
import { ProjectPicker, useSelectedDirectory } from './selected-project'

const BROWSE_LIMIT = 100

const INSTALL_LABELS: Record<Scope, string> = {
  user: 'Install for me in every project (user)',
  project: 'Install for everyone on this project (project)',
  local: 'Install for me in this project (local)'
}

const installTargets = (directory: string | undefined): ReadonlyArray<readonly [Scope, Target]> => [
  ['user', { _tag: 'UserTarget' }],
  ...(directory === undefined
    ? []
    : ([
        ['project', { _tag: 'ProjectTarget', directory }],
        ['local', { _tag: 'LocalTarget', directory }]
      ] as const))
]

const targetOf = (scope: Scope, directory: string | undefined): Target | undefined =>
  installTargets(directory).find(([candidate]) => candidate === scope)?.[1]

function InstalledRow({
  plugin,
  directory,
  change,
  confirm
}: {
  readonly plugin: InstalledPlugin
  readonly directory: string | undefined
  readonly change: PluginChange
  readonly confirm: (confirmation: Confirmation) => void
}) {
  const busy = change.state._tag === 'Running'
  const managed = plugin.scopes.some(({ scope }) => scope === 'managed')
  const writable = plugin.scopes.flatMap(({ scope }) => {
    if (scope === 'managed') return []
    const target = targetOf(scope, directory)
    return target === undefined ? [] : [{ scope, target }]
  })
  const elsewhere = installTargets(directory).filter(
    ([scope]) => !plugin.scopes.some((installed) => installed.scope === scope)
  )

  return (
    <li className="flex items-start gap-3 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm break-words">{plugin.name}</span>
        <span className="text-xs break-words text-muted-foreground">
          From {plugin.marketplace},{' '}
          {plugin.scopes.map(({ scope, version }) => `${scope} ${version}`).join(', ')}
        </span>
        {plugin.errors.map((error) => (
          <span key={error} className="text-xs break-words text-destructive">
            {error}
          </span>
        ))}
      </div>
      <Switch
        aria-label={`Enable ${plugin.name}`}
        checked={plugin.enabled}
        disabled={busy || managed}
        onCheckedChange={(enabled) =>
          change.run({
            _tag: 'SetEnabled',
            plugin: plugin.id,
            enabled,
            where: {
              _tag: 'DecidingScope',
              ...(directory === undefined ? {} : { directory })
            }
          })
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Actions for ${plugin.name}`}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuGroup>
            {directory === undefined || managed ? null : (
              <DropdownMenuItem
                onClick={() =>
                  change.run({
                    _tag: 'SetEnabled',
                    plugin: plugin.id,
                    enabled: !plugin.enabled,
                    where: { _tag: 'OnlyMeInProject', directory }
                  })
                }
              >
                {plugin.enabled ? 'Disable' : 'Enable'} only for me in this project
              </DropdownMenuItem>
            )}
            {elsewhere.map(([scope, target]) => (
              <DropdownMenuItem
                key={scope}
                onClick={() => change.run({ _tag: 'Install', plugin: plugin.id, target })}
              >
                {INSTALL_LABELS[scope]}
              </DropdownMenuItem>
            ))}
            {writable.map(({ scope, target }) => (
              <DropdownMenuItem
                key={`update-${scope}`}
                onClick={() => change.run({ _tag: 'Update', plugin: plugin.id, target })}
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
                    confirm: () => change.run({ _tag: 'Uninstall', plugin: plugin.id, target })
                  })
                }
              >
                Uninstall ({scope})
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

function AvailableRow({
  plugin,
  installed,
  directory,
  change
}: {
  readonly plugin: AvailablePlugin
  readonly installed: InstalledPlugin | undefined
  readonly directory: string | undefined
  readonly change: PluginChange
}) {
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm break-words">{plugin.name}</span>
        <span className="text-xs break-words text-muted-foreground">{plugin.marketplace}</span>
        {plugin.description === undefined ? null : (
          <span className="line-clamp-2 text-xs break-words text-muted-foreground">
            {plugin.description}
          </span>
        )}
      </div>
      {installed === undefined ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="sm"
                variant="outline"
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
                  onClick={() => change.run({ _tag: 'Install', plugin: plugin.id, target })}
                >
                  {INSTALL_LABELS[scope]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="text-xs text-muted-foreground">
          Installed ({installed.scopes.map(({ scope }) => scope).join(', ')})
        </span>
      )}
    </li>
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
          : `${matches.length} plugins`}
      </p>
      <ul className="flex flex-col divide-y">
        {matches.slice(0, BROWSE_LIMIT).map(({ plugin }) => (
          <AvailableRow
            key={plugin.id}
            plugin={plugin}
            installed={installed.get(plugin.id)}
            directory={directory}
            change={change}
          />
        ))}
      </ul>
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
  const { plugins, error, loading, refresh } = useAvailable(directory)

  return (
    <div className="flex flex-col gap-2">
      {error === undefined ? null : (
        <div role="alert" className="flex flex-col items-start gap-2 text-xs">
          <p className="break-words whitespace-pre-wrap text-destructive">{error}</p>
          <Button size="sm" variant="outline" loading={loading} onClick={refresh}>
            Try again
          </Button>
        </div>
      )}
      {loading && error === undefined ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner />
          Listing what the marketplaces offer. This can take a while.
        </p>
      ) : null}
      {plugins === undefined ? null : (
        <Browse offered={plugins} inventory={inventory} directory={directory} change={change} />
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
  const { inventory, error, loading, refresh } = useInventory(directory)
  const change = usePluginChange()
  const [confirmation, setConfirmation] = useState<Confirmation>()

  return (
    <div className="flex flex-col gap-4">
      <ProjectPicker />
      <ChangeStatus change={change} />
      {error === undefined ? null : (
        <div role="alert" className="flex flex-col items-start gap-2 text-xs">
          <p className="break-words whitespace-pre-wrap text-destructive">{error}</p>
          <Button size="sm" variant="outline" loading={loading} onClick={refresh}>
            Try again
          </Button>
        </div>
      )}
      {inventory === undefined ? (
        error === undefined ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-64 max-w-full" />
          </div>
        ) : null
      ) : (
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
              <ul className="flex flex-col divide-y">
                {inventory.installed.map((plugin) => (
                  <InstalledRow
                    key={plugin.id}
                    plugin={plugin}
                    directory={directory}
                    change={change}
                    confirm={setConfirmation}
                  />
                ))}
              </ul>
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
