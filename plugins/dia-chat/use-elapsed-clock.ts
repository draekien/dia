import { useEffect, useState, useSyncExternalStore } from 'react'

interface ClockReading {
  readonly elapsedMs: number
  readonly idleMs: number
  readonly nowMs: number
}

const TICK_MS = 1000

function performanceTimeOf(startedAtMs: number | null): number {
  if (startedAtMs === null) return performance.now()
  // @effect-diagnostics-next-line globalDate:off -- startedAtMs is a wall-clock time the host stamps, which performance.now() drifts from after a system sleep.
  return performance.now() - Math.max(0, Date.now() - startedAtMs)
}

function createClock() {
  let turnStartMs: number | null = null
  let lastActivityMs = performance.now()
  let intervalId: number | undefined
  let reading: ClockReading = {
    elapsedMs: 0,
    idleMs: 0,
    // @effect-diagnostics-next-line globalDate:off -- compared with part arrival times the host stamps from the wall clock, which performance.now() drifts from after a system sleep.
    nowMs: Date.now()
  }
  const listeners = new Set<() => void>()

  const publish = () => {
    const now = performance.now()
    reading = {
      elapsedMs: turnStartMs === null ? 0 : now - turnStartMs,
      idleMs: now - lastActivityMs,
      // @effect-diagnostics-next-line globalDate:off -- compared with part arrival times the host stamps from the wall clock, which performance.now() drifts from after a system sleep.
      nowMs: Date.now()
    }
    for (const listener of listeners) listener()
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: () => reading,
    setRunning: (running: boolean, startedAtMs: number | null) => {
      window.clearInterval(intervalId)
      intervalId = undefined
      turnStartMs = running ? performanceTimeOf(startedAtMs) : null
      if (running) intervalId = window.setInterval(publish, TICK_MS)
      publish()
    },
    markActivity: () => {
      lastActivityMs = performance.now()
      if (reading.idleMs >= TICK_MS) publish()
    }
  }
}

/**
 * The time of a running agent turn, refreshed every second while `running` is true. `elapsedMs` is
 * the time since `startedAtMs` (epoch milliseconds) while `running` is true; when `startedAtMs` is
 * null, the time since `running` last became true. 0 while `running` is false. A `startedAtMs` in
 * the future counts as now. `idleMs` is the time since the later of the mount and the last change
 * of `activitySignature`; pass a string that changes whenever the turn shows new activity. `nowMs`
 * is the wall-clock time of the reading, in epoch milliseconds.
 */
export function useElapsedClock(
  running: boolean,
  activitySignature: string,
  startedAtMs: number | null = null
): ClockReading {
  const [clock] = useState(createClock)

  useEffect(() => {
    clock.setRunning(running, startedAtMs)
    return () => clock.setRunning(false, null)
  }, [clock, running, startedAtMs])

  // biome-ignore lint/correctness/useExhaustiveDependencies: restarts the idle time whenever the activity changes
  useEffect(() => clock.markActivity(), [clock, activitySignature])

  return useSyncExternalStore(clock.subscribe, clock.read)
}
