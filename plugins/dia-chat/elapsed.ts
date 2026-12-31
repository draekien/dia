/**
 * Formats a turn's elapsed milliseconds for display: whole seconds under a
 * minute (`"12s"`), and minutes and seconds at a minute or more (`"1m 23s"`). Partial seconds
 * are floored, never rounded up.
 */
export const formatElapsed = (elapsedMs: number): string => {
  const totalSeconds = Math.floor(elapsedMs / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds}s`
}
