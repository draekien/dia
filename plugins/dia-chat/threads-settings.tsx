import { RailCardChecklist, SettingsSectionHeading, useList } from '@dia/renderer-plugin'
import { RailCardsSlot } from './slots'

/**
 * The Threads Settings page: a Session details section with a checkbox for each session rail
 * card, which chooses the cards the rail shows. Add it to `SettingsPagesSlot` with `addEntry`.
 */
export function ThreadsSettingsPage(): React.JSX.Element {
  const cards = useList(RailCardsSlot)
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-3" aria-labelledby="session-details-heading">
        <div className="flex flex-col gap-1">
          <SettingsSectionHeading id="session-details-heading">
            Session details
          </SettingsSectionHeading>
          <p className="text-xs text-ink-muted">
            Cards shown beside a thread. A card with nothing to show stays hidden until it has
            content.
          </p>
        </div>
        <RailCardChecklist cards={cards} />
      </section>
    </div>
  )
}
