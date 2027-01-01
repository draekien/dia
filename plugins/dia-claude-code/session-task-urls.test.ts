// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test yields to Node's event loop so the plugin's non-Effect callbacks run.
import { setImmediate } from 'node:timers/promises'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { OutboundMessage } from '@dia-plugin/dia-agent-adapters/session'
import type { PaneConfig } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { Duration, Effect, Option, Queue } from 'effect'
import { TestClock } from 'effect/testing'
import { vi } from 'vitest'
import { openClaudeCodeSession } from './session'

const sdk = vi.hoisted(() => ({
  output: '',
  unansweredReads: 0,
  emit: (_message: SDKMessage): void => {}
}))

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const original = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  const fakeQuery = () => {
    const pending = Effect.runSync(Queue.unbounded<SDKMessage>())
    sdk.emit = (message) => {
      Queue.offerUnsafe(pending, message)
    }
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: await Effect.runPromise(Queue.take(pending)) }),
        return: () => Promise.resolve({ done: true as const, value: undefined })
      }),
      close: () => {},
      supportedCommands: () => Promise.resolve([]),
      setPermissionMode: () => Promise.resolve(),
      getContextUsage: () => Promise.reject(new Error('not scripted')),
      getTaskOutput: () => {
        if (sdk.unansweredReads === 0) return Promise.resolve({ output: sdk.output })
        sdk.unansweredReads -= 1
        return Effect.runPromise(Effect.never)
      }
    }
  }
  return { ...original, query: fakeQuery }
})

const config: PaneConfig = {
  paneId: '00000000-0000-0000-0000-000000000001',
  cwd: 'F:/Dev/dia-verify/task-urls',
  model: 'claude-sonnet-5',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default'
}

const runningServer = {
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Start the dev server' }]
} as unknown as SDKMessage

const settle = Effect.gen(function* () {
  for (let tick = 0; tick < 10; tick++) yield* Effect.promise(() => setImmediate())
})

const open = Effect.gen(function* () {
  const emitted: Array<OutboundMessage> = []
  yield* openClaudeCodeSession(
    {
      config,
      resume: Option.none(),
      emit: (message) => Effect.sync(() => void emitted.push(message)),
      systemPromptAppend: '',
      pluginPaths: [],
      tools: Option.none()
    },
    {
      resolve: Effect.succeed(Option.some('/usr/local/bin/claude')),
      override: Effect.succeed(Option.none()),
      setOverride: () => Effect.void
    },
    () => Effect.void,
    () => Effect.void,
    () => Effect.void
  )
  yield* settle
  const taskReports = () =>
    emitted.flatMap((message) => (message._tag === 'BackgroundTasksChanged' ? [message.tasks] : []))
  return { taskReports }
})

describe('claude-code session dev server URLs', () => {
  it.effect('clears the tasks of an earlier process when it opens', () =>
    Effect.gen(function* () {
      const { taskReports } = yield* open
      assert.deepStrictEqual(taskReports(), [[]])
    })
  )

  it.effect('reports the URL a running background command printed', () =>
    Effect.gen(function* () {
      sdk.output = 'Local: http://localhost:5173/\n'
      const { taskReports } = yield* open

      sdk.emit(runningServer)
      yield* settle
      yield* TestClock.adjust(Duration.seconds(2))
      yield* settle

      assert.deepStrictEqual(taskReports().at(-1), [
        { taskId: 'b1', description: 'Start the dev server', urls: ['http://localhost:5173/'] }
      ])
    })
  )

  it.effect('reads the output again after a read that is never answered', () =>
    Effect.gen(function* () {
      sdk.output = 'Local: http://localhost:5173/\n'
      sdk.unansweredReads = 1
      const { taskReports } = yield* open

      sdk.emit(runningServer)
      yield* settle
      for (let second = 0; second < 20; second++) {
        yield* TestClock.adjust(Duration.seconds(1))
        yield* settle
      }

      assert.deepStrictEqual(taskReports().at(-1), [
        { taskId: 'b1', description: 'Start the dev server', urls: ['http://localhost:5173/'] }
      ])
    })
  )
})
