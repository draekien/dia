// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test yields to Node's event loop so the plugin's non-Effect callbacks run.
import { setImmediate } from 'node:timers/promises'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { OutboundMessage } from '@dia-plugin/dia-agent-adapters/session'
import type { PaneConfig } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { Duration, Effect, Exit, Option, Queue, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { vi } from 'vitest'
import { openClaudeCodeSession } from './session'

const sdk = vi.hoisted(() => ({
  output: '',
  unansweredReads: 0,
  unansweredStops: false,
  closed: false,
  end: (): void => {},
  stopped: [] as Array<string>,
  emit: (_message: SDKMessage): void => {}
}))

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const original = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  const fakeQuery = () => {
    const pending = Effect.runSync(Queue.unbounded<SDKMessage | 'end'>())
    sdk.end = () => {
      Queue.offerUnsafe(pending, 'end')
    }
    sdk.emit = (message) => {
      Queue.offerUnsafe(pending, message)
    }
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const value = await Effect.runPromise(Queue.take(pending))
          return value === 'end' ? { done: true, value: undefined } : { done: false, value }
        },
        return: () => {
          sdk.closed = true
          return Promise.resolve({ done: true as const, value: undefined })
        }
      }),
      close: () => {
        sdk.closed = true
      },
      interrupt: () => {
        if (sdk.closed) return Promise.reject(new Error('the query is closed'))
        sdk.stopped.push('interrupt')
        return sdk.unansweredStops ? Effect.runPromise(Effect.never) : Promise.resolve()
      },
      stopTask: (taskId: string) => {
        if (sdk.closed) return Promise.reject(new Error('the query is closed'))
        sdk.stopped.push(taskId)
        return sdk.unansweredStops ? Effect.runPromise(Effect.never) : Promise.resolve()
      },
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

const reportedServer = [
  {
    taskId: 'b1',
    description: 'Start the dev server',
    kind: 'command' as const,
    urls: ['http://localhost:5173/']
  }
]

describe('claude-code session dev server URLs', () => {
  it.effect('reports the URL a running background command printed', () =>
    Effect.gen(function* () {
      sdk.output = 'Local: http://localhost:5173/\n'
      const { taskReports } = yield* open

      sdk.emit(runningServer)
      yield* settle
      yield* TestClock.adjust(Duration.seconds(2))
      yield* settle

      assert.deepStrictEqual(taskReports().at(-1), reportedServer)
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

      assert.deepStrictEqual(taskReports().at(-1), reportedServer)
    })
  )

  const runningTasks = {
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: [
      { task_id: 'b1', task_type: 'local_bash', description: 'Start the dev server' },
      { task_id: 'a1', task_type: 'local_agent', description: 'Review the diff' }
    ]
  } as unknown as SDKMessage

  const openWithRunningTasks = Effect.gen(function* () {
    sdk.closed = false
    sdk.stopped.length = 0
    const scope = yield* Scope.make()
    yield* open.pipe(Scope.provide(scope))
    sdk.emit(runningTasks)
    yield* settle
    return scope
  })

  it.effect('interrupts the turn, then stops the running commands, when the session closes', () =>
    Effect.gen(function* () {
      sdk.unansweredStops = false
      const scope = yield* openWithRunningTasks

      yield* Scope.close(scope, Exit.void)

      assert.deepStrictEqual(sdk.stopped, ['interrupt', 'b1'])
    })
  )

  it.effect('closes the session when a stop is never answered', () =>
    Effect.gen(function* () {
      sdk.unansweredStops = true
      const scope = yield* openWithRunningTasks

      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
      for (let second = 0; second < 4; second++) {
        yield* settle
        yield* TestClock.adjust(Duration.seconds(1))
      }

      assert.isDefined(closing.pollUnsafe())
      assert.isTrue(sdk.closed)
    })
  )

  it.effect('sends nothing to a Claude Code process that has ended', () =>
    Effect.gen(function* () {
      sdk.unansweredStops = false
      const scope = yield* openWithRunningTasks
      sdk.end()
      yield* settle

      yield* Scope.close(scope, Exit.void)

      assert.deepStrictEqual(sdk.stopped, [])
    })
  )
})
