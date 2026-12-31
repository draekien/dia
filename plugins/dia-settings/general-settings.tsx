import {
  type ChoiceItem,
  ChoiceToggle,
  EntryLabelContent,
  PluginBoundary,
  useList,
  useTheme
} from '@dia/renderer-plugin'
import { GeneralSettingsSlot } from '@dia-plugin/dia-settings/slots'
import type { ThemePreference } from '@shared/domain/theme'
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'

const THEME_ITEMS: ReadonlyArray<ChoiceItem<ThemePreference>> = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'System', icon: MonitorIcon }
]

/**
 * The colour theme choice (light / dark / system): the control of the Theme row. Render it within
 * a {@link ThemeProvider}.
 */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  return <ChoiceToggle label="Theme" items={THEME_ITEMS} value={theme} onChange={setTheme} />
}

/**
 * The General settings page: one row per `GeneralSettingsSlot` entry, in `order`, with the entry's
 * label beside its control. Render it inside a scrolling container.
 */
export function GeneralSettings() {
  const rows = useList(GeneralSettingsSlot)
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col divide-y px-4 py-3">
      {rows.map((row) => (
        <div
          key={`${row.key.plugin}.${row.key.id}`}
          className="flex items-center justify-between gap-4 py-3"
        >
          <span className="text-sm text-foreground">
            <EntryLabelContent at={GeneralSettingsSlot.name} entry={row} />
          </span>
          <PluginBoundary
            plugin={row.key.plugin}
            at={GeneralSettingsSlot.name}
            resetKey={row.component}
          >
            <row.component />
          </PluginBoundary>
        </div>
      ))}
    </div>
  )
}
