import type { Query, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { Data, Duration, Effect, type Scope } from 'effect'
import type { SessionsReloaded } from './calls'

/** Longest one session's plugin reload may take before it counts as failed. */
export const RELOAD_TIMEOUT = Duration.seconds(60)

const RELOADS_AT_ONCE = 4

class ReloadFailed extends Data.TaggedError('ReloadFailed')<{ readonly cause: unknown }> {}

type ReloadableQuery = Pick<Query, 'reloadPlugins'>

interface LiveSession {
  readonly query: ReloadableQuery
  readonly onCommands: (commands: ReadonlyArray<SlashCommand>) => Effect.Effect<void>
}

/** The SDK queries that are running now. Build it with {@link makeLiveSessions}. */
export interface LiveSessions {
  /**
   * Keeps `query` until the surrounding scope closes. After each successful reload of it,
   * `onCommands` receives the slash commands it then offers.
   */
  readonly register: (
    query: ReloadableQuery,
    onCommands: LiveSession['onCommands']
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Reloads the plugins of every registered query; one that fails does not stop the others. */
  readonly reload: Effect.Effect<SessionsReloaded>
}

/** Builds an empty {@link LiveSessions}. */
export const makeLiveSessions: Effect.Effect<LiveSessions> = Effect.sync(() => {
  const live = new Set<LiveSession>()

  const register: LiveSessions['register'] = (query, onCommands) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const session = { query, onCommands }
        live.add(session)
        return session
      }),
      (session) => Effect.sync(() => live.delete(session))
    ).pipe(Effect.asVoid)

  const reloadOne = ({ query, onCommands }: LiveSession) =>
    Effect.tryPromise({
      try: () => query.reloadPlugins(),
      catch: (cause) => new ReloadFailed({ cause })
    }).pipe(
      Effect.timeout(RELOAD_TIMEOUT),
      Effect.tap(({ commands }) => onCommands(commands)),
      Effect.map(({ error_count }) => ({ reloaded: 1, failed: 0, pluginErrors: error_count })),
      Effect.catch((error) =>
        Effect.logWarning('Could not reload the plugins of a session', { error }).pipe(
          Effect.as({ reloaded: 0, failed: 1, pluginErrors: 0 })
        )
      )
    )

  const reload = Effect.suspend(() =>
    Effect.forEach([...live], reloadOne, { concurrency: RELOADS_AT_ONCE })
  ).pipe(
    Effect.map((results) =>
      results.reduce<SessionsReloaded>(
        (total, result) => ({
          reloaded: total.reloaded + result.reloaded,
          failed: total.failed + result.failed,
          pluginErrors: total.pluginErrors + result.pluginErrors
        }),
        { reloaded: 0, failed: 0, pluginErrors: 0 }
      )
    ),
    Effect.tap((result) => Effect.logInfo('Reloaded the plugins of running sessions', result))
  )

  return { register, reload }
})
