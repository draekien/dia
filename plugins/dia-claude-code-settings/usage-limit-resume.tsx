import { type ChoiceItem, ChoiceToggle, callHostWhenServed } from '@dia/renderer-plugin'
import { Parking } from '@dia-plugin/dia-agent-adapters/session'
import { GetUsageLimitResume, SetUsageLimitResume } from '@dia-plugin/dia-runs/calls'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { HandIcon, PlayIcon } from 'lucide-react'

const USAGE_LIMIT_RESUME_ITEMS: ReadonlyArray<ChoiceItem<Parking.UsageLimitResume>> = [
  { value: 'automatic', label: 'Resume automatically', icon: PlayIcon },
  { value: 'manual', label: 'Wait for me', icon: HandIcon }
]

const storedUsageLimitResumeAtom = Atom.make(
  callHostWhenServed('dia-runs', GetUsageLimitResume, {}).pipe(
    Effect.tap((mode) => Effect.logDebug('Loaded the usage-limit resume mode', { mode }))
  )
).pipe(Atom.keepAlive)

const chosenUsageLimitResumeAtom = Atom.make<Parking.UsageLimitResume | null>(null).pipe(
  Atom.keepAlive
)

const usageLimitResumeAtom = Atom.writable(
  (get): Parking.UsageLimitResume =>
    get(chosenUsageLimitResumeAtom) ??
    AsyncResult.getOrElse(
      get(storedUsageLimitResumeAtom),
      () => Parking.DEFAULT_USAGE_LIMIT_RESUME
    ),
  (ctx, mode: Parking.UsageLimitResume) => {
    ctx.set(chosenUsageLimitResumeAtom, mode)
    Effect.runFork(
      callHostWhenServed('dia-runs', SetUsageLimitResume, { mode }).pipe(
        Effect.catch((error) =>
          Effect.logWarning('Could not store the usage-limit resume mode', {
            mode,
            reason: error._tag
          })
        )
      )
    )
  }
).pipe(Atom.keepAlive)

/**
 * The choice of what dia does when a usage limit resets: `automatic` sends `continue` to the
 * parked agents, `manual` waits for the user. Picking one stores it and applies it to agents
 * already parked.
 */
export function UsageLimitResumeToggle() {
  const mode = useAtomValue(usageLimitResumeAtom)
  const setMode = useAtomSet(usageLimitResumeAtom)
  return (
    <ChoiceToggle
      label="When the usage limit resets"
      items={USAGE_LIMIT_RESUME_ITEMS}
      value={mode}
      onChange={setMode}
    />
  )
}
