import { PluginBoundary, PluginFailed, SettingsSectionHeading, useList } from '@dia/renderer-plugin'
import { RailChecklist } from './session-rail'
import { RailRowsSlot, ThreadsSettingsSectionsSlot } from './slots'

/**
 * The Threads Settings page: a Session details section with a checkbox for each session rail
 * card and each of its rows, which chooses what the rail shows, then the sections other plugins add to
 * `ThreadsSettingsSectionsSlot`. Add it to `SettingsPagesSlot` with `addEntry`.
 */
export function ThreadsSettingsPage(): React.JSX.Element {
  const rows = useList(RailRowsSlot)
  const sections = useList(ThreadsSettingsSectionsSlot)
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-3" aria-labelledby="session-details-heading">
        <div className="flex flex-col gap-1">
          <SettingsSectionHeading id="session-details-heading">
            Session details
          </SettingsSectionHeading>
          <p className="text-xs text-muted-foreground">
            Cards and rows shown beside a thread. A card with nothing to show stays hidden until it
            has content.
          </p>
        </div>
        <RailChecklist rows={rows} />
      </section>
      {sections.map((section) => (
        <PluginBoundary
          key={`${section.key.plugin}/${section.id}`}
          plugin={section.key.plugin}
          at={ThreadsSettingsSectionsSlot.name}
          resetKey={section.component}
          fallback={(error, retry) => (
            <PluginFailed plugin={section.key.plugin} error={error} onRetry={retry} />
          )}
        >
          <section.component />
        </PluginBoundary>
      ))}
    </div>
  )
}
