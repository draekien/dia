import type { SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from '@effect/vitest'
import { Effect, Exit, Fiber, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { makeLiveSessions, RELOAD_TIMEOUT } from './live-sessions'

const command: SlashCommand = { name: 'greet', description: 'Says hello', argumentHint: '' }

const reloading = (errorCount = 0) => ({
  reloadPlugins: async () => ({
    commands: [command],
    agents: [],
    plugins: [],
    mcpServers: [],
    error_count: errorCount
  })
})

const ignore = () => Effect.void

describe('reload', () => {
  it.effect('reports nothing reloaded when no session is running', () =>
    Effect.gen(function* () {
      const sessions = yield* makeLiveSessions

      expect(yield* sessions.reload).toEqual({ reloaded: 0, failed: 0, pluginErrors: 0 })
    })
  )

  it.effect('hands each session its new commands and sums the plugin errors', () =>
    Effect.gen(function* () {
      const sessions = yield* makeLiveSessions
      const received: Array<ReadonlyArray<SlashCommand>> = []
      const record = (commands: ReadonlyArray<SlashCommand>) =>
        Effect.sync(() => {
          received.push(commands)
        })
      yield* sessions.register(reloading(2), record)
      yield* sessions.register(reloading(1), record)

      expect(yield* sessions.reload).toEqual({ reloaded: 2, failed: 0, pluginErrors: 3 })
      expect(received).toEqual([[command], [command]])
    })
  )

  it.effect('counts a session that rejects or does not answer and reloads the rest', () =>
    Effect.gen(function* () {
      const sessions = yield* makeLiveSessions
      yield* sessions.register({ reloadPlugins: () => Promise.reject(new Error('closed')) }, ignore)
      yield* sessions.register({ reloadPlugins: () => Promise.race<never>([]) }, ignore)
      yield* sessions.register(reloading(), ignore)

      const running = yield* Effect.forkChild(sessions.reload)
      yield* TestClock.adjust(RELOAD_TIMEOUT)

      expect(yield* Fiber.join(running)).toEqual({ reloaded: 1, failed: 2, pluginErrors: 0 })
    })
  )

  it.effect('leaves out a session whose scope has closed', () =>
    Effect.gen(function* () {
      const sessions = yield* makeLiveSessions
      const scope = yield* Scope.make()
      yield* sessions.register(reloading(), ignore).pipe(Scope.provide(scope))
      yield* Scope.close(scope, Exit.void)

      expect((yield* sessions.reload).reloaded).toBe(0)
    })
  )
})
