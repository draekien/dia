import { Effect, Path } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

/**
 * Builds the reader of the system prompt line that tells an agent where it works. Given the
 * directory a session opens in, the reader returns a line naming it as the main checkout, or as a
 * git worktree with a warning about parallel threads. It returns an empty string when the directory
 * is not in a git repository or git cannot be run in it, and it never fails. Needs `git` on the
 * `PATH`.
 */
export const makeWorkspacePrompt = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const path = yield* Path.Path

  return Effect.fn('WorkspacePrompt.read')(function* (directory: string) {
    const output = yield* spawner
      .string(
        ChildProcess.make(
          'git',
          ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'],
          { cwd: directory }
        )
      )
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning('Could not run git to describe a run directory', {
            directory,
            cause
          }).pipe(Effect.as(''))
        )
      )
    const [gitDirectory, commonDirectory] = output.trim().split('\n')
    if (gitDirectory === undefined || commonDirectory === undefined) {
      yield* Effect.logDebug('No workspace line for a run directory', { directory })
      return ''
    }
    if (gitDirectory === commonDirectory) {
      return `You are working in the main checkout of this project at ${directory}.`
    }
    const mainCheckout =
      path.basename(commonDirectory) === '.git'
        ? `, made from the main checkout at ${path.dirname(commonDirectory)}`
        : ''
    return `You are working in a git worktree at ${directory}${mainCheckout}. Other threads may be working on this project in parallel, each with its own dev servers, so do not assume a running process or a port in use is yours.`
  })
})
