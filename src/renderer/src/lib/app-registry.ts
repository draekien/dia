import { scheduleTask } from '@effect/atom-react'
import { AtomRegistry } from 'effect/reactivity'

/**
 * The atom registry the whole renderer shares. `main.tsx` provides it to React through
 * `RegistryContext`; code outside React (plugin actions) reads and writes atoms through it.
 */
export const appRegistry = AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 })
