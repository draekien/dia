import type { ListEntry } from '@dia/plugin'
import {
  Button,
  cn,
  PluginBoundary,
  PluginFailed,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useList,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import { type AdapterPanel, AdapterPanelsSlot } from '@dia-plugin/dia-agent-adapters/slots'
import type { SettingsPageProps } from '@dia-plugin/dia-settings/slots'
import {
  PluginListKey,
  pluginStatusLabel,
  SettingsUiKey,
  settingsUiOrAbsent
} from '@dia-plugin/dia-settings/ui'
import { useEffect } from 'react'

type Panel = ListEntry<AdapterPanel>

const PAGE_COLUMN = 'mx-auto w-full max-w-2xl px-4'

const adapterOf = (section: string): string => section.split('/')[0]

function PanelTabs({
  panel,
  requested,
  onChoose
}: {
  readonly panel: Panel
  readonly requested: string | undefined
  readonly onChoose: (tab: string) => void
}) {
  const shown = panel.tabs.find((tab) => tab.id === requested) ?? panel.tabs[0]

  return (
    <Tabs value={shown.id} onValueChange={onChoose} className="gap-0">
      <div className="border-b pb-1">
        <div className={PAGE_COLUMN}>
          <TabsList variant="line" aria-label={`${panel.label} settings`}>
            {panel.tabs.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </div>
      <TabsContent value={shown.id}>
        <div className={cn(PAGE_COLUMN, 'py-6')}>
          <PluginBoundary
            key={shown.id}
            plugin={panel.key.plugin}
            at={AdapterPanelsSlot.name}
            resetKey={shown.component}
            fallback={(error, retry) => (
              <PluginFailed plugin={panel.key.plugin} error={error} onRetry={retry} />
            )}
          >
            <shown.component />
          </PluginBoundary>
        </div>
      </TabsContent>
    </Tabs>
  )
}

/**
 * The Adapters settings page: a picker of the adapter plugins, the selected adapter's status line,
 * and the tabs of its panel from `AdapterPanelsSlot`. A section is `<adapter>` or
 * `<adapter>/<tab>`. The page shows `requestedSection` when its adapter is loaded, else
 * `lastSection` when its adapter is, else the first adapter; without a tab, or with one the panel
 * does not have, the first tab shows. Add it to `SettingsPagesSlot`.
 */
export function AdapterSettings({
  requestedSection,
  lastSection,
  onSectionShown
}: SettingsPageProps) {
  const plugins = useServiceAtom(PluginListKey, (list) => list.plugins, undefined)
  const panels = useList(AdapterPanelsSlot)
  const settings = settingsUiOrAbsent(useProvided(SettingsUiKey))
  const adapters = plugins?.filter((plugin) => plugin.category === 'adapter')
  const names = adapters?.map((plugin) => plugin.name) ?? []
  const section = [requestedSection, lastSection].find(
    (candidate) => candidate !== undefined && names.includes(adapterOf(candidate))
  )
  const selected = section === undefined ? names[0] : adapterOf(section)
  const tab = section?.split('/')[1]
  const panelOf = (name: string | undefined) => panels.find((panel) => panel.id === name)
  const labelOf = (name: string) => panelOf(name)?.label ?? name

  useEffect(() => {
    const shown = section ?? selected
    if (plugins === undefined || shown === lastSection) return
    onSectionShown(
      shown === undefined ? undefined : { id: shown, label: labelOf(adapterOf(shown)) }
    )
  })

  if (adapters === undefined) {
    return (
      <div
        role="status"
        className="flex flex-col gap-2 px-4 py-6"
        aria-busy="true"
        aria-label="Loading adapters"
      >
        <Skeleton className="h-10 w-full max-w-xs" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
    )
  }

  if (adapters.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 px-4 py-6">
        <p className="text-sm text-muted-foreground">No adapter plugin is installed</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => settings.open({ plugin: 'dia-settings', id: 'plugins' })}
        >
          Open Plugins
        </Button>
      </div>
    )
  }

  const panel = panelOf(selected)
  const status = adapters.find((plugin) => plugin.name === selected)?.status

  return (
    <div className="flex flex-col">
      <div className={cn(PAGE_COLUMN, 'flex items-center gap-3 py-3')}>
        <Select
          value={selected ?? null}
          onValueChange={(name) => {
            if (name !== null) onSectionShown({ id: name, label: labelOf(name) })
          }}
        >
          <SelectTrigger aria-label="Adapter">
            <SelectValue>{selected === undefined ? null : labelOf(selected)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {adapters.map((plugin) => (
                <SelectItem key={plugin.name} value={plugin.name}>
                  {labelOf(plugin.name)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {panel === undefined ? (
            status === undefined ? null : (
              pluginStatusLabel(status)
            )
          ) : (
            <PluginBoundary
              key={panel.id}
              plugin={panel.key.plugin}
              at={AdapterPanelsSlot.name}
              resetKey={panel.statusLine}
            >
              <panel.statusLine />
            </PluginBoundary>
          )}
        </span>
      </div>
      {panel === undefined ? (
        <div className="border-t py-6">
          <p className={cn(PAGE_COLUMN, 'text-sm text-muted-foreground')}>
            This adapter has no settings.
          </p>
        </div>
      ) : (
        <PanelTabs
          key={panel.id}
          panel={panel}
          requested={tab}
          onChoose={(next) =>
            onSectionShown({ id: `${panel.id}/${next}`, label: labelOf(panel.id) })
          }
        />
      )}
    </div>
  )
}
