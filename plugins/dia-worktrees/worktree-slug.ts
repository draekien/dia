import { DateTime, Effect, Random } from 'effect'

/**
 * Produces a worktree slug of the form `<yymmdd>-<8 hex>` (e.g. `261223-3f9a1c2e`), the UTC
 * date from `Clock` followed by characters from `Random`, for naming a pane's git worktree branch
 * and directory. Two calls return the same slug only when they fall on the same UTC date and draw
 * the same 32 bits, so callers still check the branch and directory against what exists.
 */
export const generateWorktreeSlug = Effect.fn('generateWorktreeSlug')(function* () {
  const date = DateTime.formatIsoDateUtc(yield* DateTime.now)
    .slice(2)
    .replaceAll('-', '')
  const random = yield* Random.nextIntBetween(0, 0xffffffff)
  return `${date}-${random.toString(16).padStart(8, '0')}`
})
