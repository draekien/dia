import type { ListEntry } from '@dia/plugin'
import {
  Button,
  cn,
  openSettings,
  PluginBoundary,
  PluginFailed,
  pluginStatusLabel,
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
  usePluginList
} from '@dia/renderer-plugin'
import { type AdapterPanel, AdapterPanelsSlot } from '@dia-plugin/dia-agent-adapters/slots'
import type { SettingsPageProps } from '@dia-plugin/dia-settings/slots'
import { useEffect, useState } from 'react'

type Panel = ListEntry<AdapterPanel>

const PAGE_COLUMN = 'mx-auto w-full max-w-2xl px-4'

function PanelTabs({ panel }: { readonly panel: Panel }) {
  const [chosen, setChosen] = useState(panel.tabs[0].id)
  const shown = panel.tabs.find((tab) => tab.id === chosen) ?? panel.tabs[0]

  return (
    <Tabs value={shown.id} onValueChange={setChosen} className="gap-0">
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
      </TabsContent>
    </Tabs>
  )
}

/**
 * The Adapters settings page: a picker of the adapter plugins, the selected adapter's status line,
 * and the tabs of its panel from `AdapterPanelsSlot`. The selected adapter is `requestedSection` when
 * it is loaded, else `lastSection` when it is still loaded, else the first adapter. Add it to
 * `SettingsPagesSlot`.
 */
export function AdapterSettings({
  requestedSection,
  lastSection,
  onSectionShown
}: SettingsPageProps) {
  const { plugins } = usePluginList()
  const panels = useList(AdapterPanelsSlot)
  const adapters = plugins?.filter((plugin) => plugin.category === 'adapter')
  const names = adapters?.map((plugin) => plugin.name) ?? []
  const selected =
    [requestedSection, lastSection].find((name) => name !== undefined && names.includes(name)) ??
    names[0]
  const panelOf = (name: string | undefined) => panels.find((panel) => panel.id === name)
  const labelOf = (name: string) => panelOf(name)?.label ?? name

  useEffect(() => {
    if (plugins === undefined || selected === lastSection) return
    onSectionShown(selected === undefined ? undefined : { id: selected, label: labelOf(selected) })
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
          onClick={() => openSettings({ plugin: 'dia-settings', id: 'plugins' })}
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
        <PanelTabs key={panel.id} panel={panel} />
      )}
    </div>
  )
}
