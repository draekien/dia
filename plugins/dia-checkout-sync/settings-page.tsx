import {
  callHost,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading
} from '@dia/renderer-plugin'
import { Effect } from 'effect'
import {
  CHECKOUT_SYNC_PLUGIN,
  SaveCheckoutSyncSettings,
  SyncEvery,
  SyncOff,
  type SyncSchedule
} from './calls'
import {
  type CheckoutSyncStatusAtom,
  useCheckoutSyncStatus
} from './hooks/use-checkout-sync-status'

const OPTIONS = [
  { value: '5', label: 'Every 5 minutes', schedule: SyncEvery.make({ minutes: 5 }) },
  { value: '15', label: 'Every 15 minutes', schedule: SyncEvery.make({ minutes: 15 }) },
  { value: '30', label: 'Every 30 minutes', schedule: SyncEvery.make({ minutes: 30 }) },
  { value: 'off', label: 'Off', schedule: SyncOff.make({}) }
] as const

const optionValueOf = (schedule: SyncSchedule) =>
  schedule._tag === 'SyncOff' ? 'off' : String(schedule.minutes)

const save = (schedule: SyncSchedule) =>
  Effect.runFork(
    callHost(CHECKOUT_SYNC_PLUGIN, SaveCheckoutSyncSettings, { settings: { schedule } }).pipe(
      Effect.tap(() =>
        Effect.logInfo('Sent the checkout sync schedule to the host', {
          schedule: schedule._tag
        })
      ),
      Effect.catch((error) =>
        Effect.logWarning('Could not save the checkout sync schedule', { reason: error._tag })
      )
    )
  )

/**
 * The Settings › Checkout sync page: how often dia fetches each project's `origin` and
 * fast-forwards its checkout, saved when an option is chosen. The select shows the saved schedule
 * from `statusAtom`, and is disabled until it arrives and while the host entry is not serving.
 * Add it to `SettingsPagesSlot` with `addEntry`.
 */
export function CheckoutSyncSettingsPage({
  statusAtom
}: {
  readonly statusAtom: CheckoutSyncStatusAtom
}): React.JSX.Element {
  const status = useCheckoutSyncStatus(statusAtom)
  const selected = status === undefined ? null : optionValueOf(status.schedule)
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-6" aria-labelledby="checkout-sync-heading">
        <SettingsSectionHeading id="checkout-sync-heading">
          Project checkouts
        </SettingsSectionHeading>
        <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,auto)] sm:gap-6">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span id="checkout-sync-label" className="text-sm text-foreground">
              Sync with origin
            </span>
            <span className="text-xs text-muted-foreground">
              Fetches each project's origin and fast-forwards its checkout when it is on the default
              branch, has no uncommitted changes or unpushed commits, and no thread is running in
              it. Worktrees are not changed.
            </span>
          </div>
          <Select
            value={selected}
            disabled={selected === null}
            onValueChange={(value) => {
              const option = OPTIONS.find((candidate) => candidate.value === value)
              if (option !== undefined) save(option.schedule)
            }}
          >
            <SelectTrigger className="w-full" aria-labelledby="checkout-sync-label">
              <SelectValue>
                {OPTIONS.find((option) => option.value === selected)?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>
    </div>
  )
}
