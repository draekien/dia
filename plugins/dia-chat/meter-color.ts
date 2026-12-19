const AMBER_START = 0.5

/** The fill share (0 to 1) at which a meter is fully amber. */
export const AMBER_FULL = 0.75

/** The fill share (0 to 1) at which a meter turns red when no other red point applies. */
export const RED_WITHOUT_THRESHOLD = 0.9

const NEUTRAL = 'var(--muted-foreground)'
const AMBER = 'var(--pulse-amber)'

/** The CSS colour of a full meter, for use as a CSS `color`, `stroke` or `background-color`. */
export const RED = 'var(--pulse-red)'

const blend = (space: 'oklab' | 'oklch', to: string, from: string, share: number): string =>
  `color-mix(in ${space}, ${to} ${Math.round(share * 100)}%, ${from})`

/**
 * The CSS colour of a meter filled to `fraction` (0 to 1): neutral up to 0.5, blending to amber
 * at 0.75, then to red at `red` (0.9 when omitted), and red from there. Use the result as a CSS `color` or
 * `background-color`.
 */
export const fractionColor = (fraction: number, red = RED_WITHOUT_THRESHOLD): string => {
  if (fraction >= red) return RED
  if (fraction <= AMBER_START) return NEUTRAL
  if (fraction < AMBER_FULL) {
    return blend('oklab', AMBER, NEUTRAL, (fraction - AMBER_START) / (AMBER_FULL - AMBER_START))
  }
  if (fraction === AMBER_FULL) return AMBER
  return blend('oklch', RED, AMBER, (fraction - AMBER_FULL) / (red - AMBER_FULL))
}
