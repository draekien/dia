import { Button, Tooltip, TooltipContent, TooltipTrigger, useProvided } from '@dia/renderer-plugin'
import { SettingsUiKey, settingsUiOrAbsent } from '@dia-plugin/dia-settings/ui'
import { Effect } from 'effect'
import { CircleAlertIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect } from 'react'
import { CHECKOUT_SYNC_PAGE, CHECKOUT_SYNC_PLUGIN, type ProjectSyncResult } from './calls'
import {
  type CheckoutSyncStatusAtom,
  useCheckoutSyncStatus
} from './hooks/use-checkout-sync-status'
import { outcomeText, summarize, timeOf } from './status-text'

const log = (message: string, annotations?: Record<string, unknown>) =>
  Effect.runSync(Effect.logDebug(message, annotations))

function ResultLine({ result }: { readonly result: ProjectSyncResult }) {
  return (
    <li>
      <span className="font-medium">{result.name}</span>
      {': '}
      {outcomeText(result.outcome).map((part) => (
        <span key={part.text} className={part.literal ? 'font-mono' : undefined}>
          {part.text}
        </span>
      ))}
      <span className="tabular-nums">{` at ${timeOf(result.at)}`}</span>
    </li>
  )
}

/**
 * The status bar entry for checkout sync. It shows "Checkouts synced", or the counts of synced,
 * skipped and failed project checkouts, with each project's last sync in its tooltip, and opens
 * Settings › Checkout sync on click. It renders nothing while syncing is off, before the first
 * status arrives, while the host entry is not serving, and while no project has a result to show.
 * Add it to `StatusBarItemsSlot` with the atom `renderer.ts` makes.
 */
export function CheckoutSyncEntry({
  statusAtom
}: {
  readonly statusAtom: CheckoutSyncStatusAtom
}): React.JSX.Element | null {
  const status = useCheckoutSyncStatus(statusAtom)
  const settings = settingsUiOrAbsent(useProvided(SettingsUiKey))
  const summary = status === undefined ? undefined : summarize(status)
  const label = summary?.label
  useEffect(() => {
    if (label !== undefined) log('Showed the checkout sync status', { label })
  }, [label])
  if (status === undefined || summary === undefined) return null
  const Icon = summary.failed ? CircleAlertIcon : RefreshCwIcon
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="text-foreground"
            onClick={() => settings.open({ plugin: CHECKOUT_SYNC_PLUGIN, id: CHECKOUT_SYNC_PAGE })}
          />
        }
      >
        <Icon aria-hidden className={summary.failed ? 'text-destructive' : undefined} />
        {summary.label}
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-md">
        <ul className="flex flex-col gap-1">
          {status.projects.map((result) => (
            <ResultLine key={result.projectId} result={result} />
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}
