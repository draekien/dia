import type { Git } from '@dia-plugin/dia-git/git'
import { Effect, Option } from 'effect'

/**
 * The system prompt line that tells an agent where it works: the main checkout, or a git worktree
 * with a warning about parallel threads. `directory` is the directory the session opens in. Returns
 * an empty string when `git` is `None` or `directory` is not in a repository; it never fails.
 */
export const readWorkspacePrompt = Effect.fn('WorkspacePrompt.read')(function* (
  git: Option.Option<Git>,
  directory: string
) {
  const checkout = Option.isSome(git) ? yield* git.value.checkout(directory) : Option.none<never>()
  if (Option.isNone(checkout)) {
    yield* Effect.logDebug('No workspace line for a run directory', { directory })
    return ''
  }
  if (!checkout.value.linked) {
    return `You are working in the main checkout of this project at ${directory}.`
  }
  const mainCheckout = Option.match(checkout.value.mainCheckout, {
    onNone: () => '',
    onSome: (path) => `, made from the main checkout at ${path}`
  })
  return `You are working in a git worktree at ${directory}${mainCheckout}. Other threads may be working on this project in parallel, each with its own dev servers, so do not assume a running process or a port in use is yours.`
})
