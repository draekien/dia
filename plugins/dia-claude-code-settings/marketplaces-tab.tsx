import {
  Button,
  Input,
  List,
  type ListInstance,
  ListRow,
  ListRowAction,
  ListRowFact,
  ListRowLink,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading,
  useListKeyboard,
  useListRow
} from '@dia/renderer-plugin'
import {
  AddMarketplace,
  type Marketplace,
  RefreshMarketplace,
  RemoveMarketplace,
  type Scope,
  targetFor,
  UserTarget
} from '@dia-plugin/dia-claude-code/calls'
import { RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ChangeStatus } from './change-status'
import { type Confirmation, ConfirmDialog } from './confirm-dialog'
import { type PluginChange, useInventory, usePluginChange } from './hooks/use-claude-plugins'
import { useSelectedDirectory } from './hooks/use-selected-project'
import { ReadFailure, ReadPending } from './read-status'
import { RowDetail, RowName } from './row-parts'
import { ProjectPicker } from './selected-project'

const SCOPE_LABELS: Record<Scope, string> = {
  user: 'For me (user)',
  project: 'This project (project)',
  local: 'Me, this project (local)'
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
    change.run(
      AddMarketplace.make({
        source: trimmed,
        target: targetFor(scope, directory) ?? UserTarget.make({})
      })
    )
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
  list,
  marketplace,
  directory,
  change,
  confirm
}: {
  readonly list: ListInstance
  readonly marketplace: Marketplace
  readonly directory: string | undefined
  readonly change: PluginChange
  readonly confirm: (confirmation: Confirmation) => void
}) {
  const row = useListRow(list, marketplace.name)
  const busy = change.state._tag === 'Running'
  const { name, origin, installedPlugins } = marketplace
  const where = directory === undefined ? {} : { directory }

  return (
    <ListRow {...row.rowProps} className="flex-wrap">
      <ListRowLink {...row.linkProps} render={<div />} className="py-1.5">
        <RowName>{name}</RowName>
        <ListRowFact className="text-xs text-muted-foreground tabular-nums">
          {installedPlugins.length} installed
        </ListRowFact>
      </ListRowLink>
      <ListRowAction
        label="Refresh"
        disabled={busy}
        onClick={() => change.run(RefreshMarketplace.make({ name, ...where }))}
      >
        <RefreshCwIcon />
      </ListRowAction>
      <ListRowAction
        label="Remove"
        disabled={busy}
        onClick={() =>
          confirm({
            title: `Remove ${name}?`,
            description:
              installedPlugins.length === 0
                ? 'This removes the marketplace from every scope.'
                : `This removes the marketplace from every scope and uninstalls ${installedPlugins.join(', ')}, deleting their saved data.`,
            action: 'Remove marketplace',
            confirm: () => change.run(RemoveMarketplace.make({ name, ...where }))
          })
        }
      >
        <Trash2Icon />
      </ListRowAction>
      <RowDetail>
        <p className="text-xs break-all text-muted-foreground">{origin}</p>
      </RowDetail>
    </ListRow>
  )
}

/**
 * The Marketplaces tab of the Claude Code adapter: add a plugin marketplace, and refresh or remove
 * the configured ones.
 */
export function ClaudeCodeMarketplaces() {
  const directory = useSelectedDirectory()
  const read = useInventory(directory)
  const inventory = read.value
  const change = usePluginChange()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const list = useListKeyboard()

  return (
    <div className="flex flex-col gap-4">
      <ProjectPicker />
      <section className="flex flex-col gap-2" aria-labelledby="marketplaces-heading">
        <SettingsSectionHeading id="marketplaces-heading">Marketplaces</SettingsSectionHeading>
        <AddMarketplaceForm directory={directory} change={change} />
        <ChangeStatus change={change} />
        <ReadFailure read={read} />
        <ReadPending read={read} />
        {inventory === undefined ? null : inventory.marketplaces.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">
            No marketplaces yet. Add one to install plugins from it.
          </p>
        ) : (
          <List {...list.getListProps()} aria-labelledby="marketplaces-heading">
            {inventory.marketplaces.map((marketplace) => (
              <MarketplaceRow
                key={marketplace.name}
                list={list}
                marketplace={marketplace}
                directory={directory}
                change={change}
                confirm={setConfirmation}
              />
            ))}
          </List>
        )}
      </section>
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(undefined)} />
    </div>
  )
}
