import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading,
  Skeleton
} from '@dia/renderer-plugin'
import type { Marketplace, Scope, Target } from '@dia-plugin/dia-claude-code/calls'
import { type FormEvent, useState } from 'react'
import { ChangeStatus } from './change-status'
import { type Confirmation, ConfirmDialog } from './confirm-dialog'
import { type PluginChange, useInventory, usePluginChange } from './hooks/use-claude-plugins'
import { ProjectPicker, useSelectedDirectory } from './selected-project'

const SCOPE_LABELS: Record<Scope, string> = {
  user: 'For me (user)',
  project: 'This project (project)',
  local: 'Me, this project (local)'
}

const targetFor = (scope: Scope, directory: string | undefined): Target => {
  if (scope === 'user' || directory === undefined) return { _tag: 'UserTarget' }
  return { _tag: scope === 'project' ? 'ProjectTarget' : 'LocalTarget', directory }
}

function AddMarketplaceForm({
  directory,
  change
}: {
  readonly directory: string | undefined
  readonly change: PluginChange
}) {
  const [source, setSource] = useState('')
  const [chosen, setChosen] = useState<Scope>('user')
  const scope = directory === undefined ? 'user' : chosen
  const trimmed = source.trim()
  const invalid = trimmed.startsWith('-')

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (trimmed === '' || invalid) return
    change.run({
      _tag: 'AddMarketplace',
      source: trimmed,
      target: targetFor(scope, directory)
    })
  }

  return (
    <form className="flex flex-col gap-1" onSubmit={add}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          className="min-w-0 flex-1"
          aria-label="Marketplace source"
          aria-invalid={invalid}
          placeholder="owner/repo, git URL or folder path"
          value={source}
          onChange={(event) => setSource(event.target.value)}
        />
        <Select value={scope} onValueChange={(value) => setChosen(value as Scope)}>
          <SelectTrigger aria-label="Add to scope">
            <SelectValue>{SCOPE_LABELS[scope]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {(['user', 'project', 'local'] as const).map((option) => (
                <SelectItem
                  key={option}
                  value={option}
                  disabled={option !== 'user' && directory === undefined}
                >
                  {SCOPE_LABELS[option]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          type="submit"
          size="sm"
          disabled={trimmed === '' || invalid || change.state._tag === 'Running'}
        >
          Add marketplace
        </Button>
      </div>
      {invalid ? (
        <span className="text-xs text-destructive">A source cannot start with “-”.</span>
      ) : null}
    </form>
  )
}

function MarketplaceRow({
  marketplace,
  directory,
  change,
  confirm
}: {
  readonly marketplace: Marketplace
  readonly directory: string | undefined
  readonly change: PluginChange
  readonly confirm: (confirmation: Confirmation) => void
}) {
  const busy = change.state._tag === 'Running'
  const { name, origin, installedPlugins } = marketplace
  const where = directory === undefined ? {} : { directory }

  return (
    <li className="flex items-start gap-3 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm break-words">{name}</span>
        <span className="text-xs break-all text-muted-foreground">{origin}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {installedPlugins.length} installed
        </span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-label={`Refresh ${name}`}
        onClick={() => change.run({ _tag: 'RefreshMarketplace', name, ...where })}
      >
        Refresh
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-label={`Remove ${name}`}
        onClick={() =>
          confirm({
            title: `Remove ${name}?`,
            description:
              installedPlugins.length === 0
                ? 'This removes the marketplace from every scope.'
                : `This removes the marketplace from every scope and uninstalls ${installedPlugins.join(', ')}, deleting their saved data.`,
            action: 'Remove marketplace',
            confirm: () => change.run({ _tag: 'RemoveMarketplace', name, ...where })
          })
        }
      >
        Remove
      </Button>
    </li>
  )
}

/**
 * The Marketplaces tab of the Claude Code adapter: add a plugin marketplace, and refresh or remove
 * the configured ones.
 */
export function ClaudeCodeMarketplaces() {
  const directory = useSelectedDirectory()
  const { inventory, error, loading, refresh } = useInventory(directory)
  const change = usePluginChange()
  const [confirmation, setConfirmation] = useState<Confirmation>()

  return (
    <div className="flex flex-col gap-4">
      <ProjectPicker />
      <section className="flex flex-col gap-2" aria-labelledby="marketplaces-heading">
        <SettingsSectionHeading id="marketplaces-heading">Marketplaces</SettingsSectionHeading>
        <AddMarketplaceForm directory={directory} change={change} />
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
        ) : inventory.marketplaces.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">
            No marketplaces yet. Add one to install plugins from it.
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {inventory.marketplaces.map((marketplace) => (
              <MarketplaceRow
                key={marketplace.name}
                marketplace={marketplace}
                directory={directory}
                change={change}
                confirm={setConfirmation}
              />
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(undefined)} />
    </div>
  )
}
