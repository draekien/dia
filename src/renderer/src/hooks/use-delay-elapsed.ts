import { Duration } from 'effect'
import { useEffect, useState } from 'react'

/**
 * Whether `delay` has passed since the calling component mounted: `false` until then, `true` from
 * the next render on. Use it to hide a loading message that would only flash for a fast result.
 * A re-render that passes an equal delay does not restart the count.
 */
export function useDelayElapsed(delay: Duration.Input): boolean {
  const [elapsed, setElapsed] = useState(false)
  const delayMs = Duration.toMillis(delay)
  useEffect(() => {
    // @effect-diagnostics-next-line globalTimers:off -- a React effect times the delay; no Effect runtime runs it.
    const timer = setTimeout(() => setElapsed(true), delayMs)
    return () => clearTimeout(timer)
  }, [delayMs])
  return elapsed
}
