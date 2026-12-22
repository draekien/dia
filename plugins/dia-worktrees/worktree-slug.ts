import { Clock, DateTime, Effect, Random } from 'effect'

/**
 * Produces a worktree slug of the form `<yymmdd>-<8 hex>` (e.g. `261223-3f9a1c2e`), the UTC
 * date from `Clock` followed by characters from `Random`, for naming a pane's git worktree branch
 * and directory. Two calls return the same slug only when they fall on the same UTC date and draw
 * the same 32 bits, so callers still check the branch and directory against what exists.
 */
export const generateWorktreeSlug = Effect.fn('generateWorktreeSlug')(function* () {
  const now = yield* Clock.currentTimeMillis
  const date = DateTime.formatIso(DateTime.makeUnsafe(now)).slice(2, 10).replaceAll('-', '')
  const half = Effect.map(Random.nextIntBetween(0, 0xffff), (n) => n.toString(16).padStart(4, '0'))
  return `${date}-${yield* half}${yield* half}`
})
