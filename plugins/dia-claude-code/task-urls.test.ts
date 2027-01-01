// @effect-diagnostics-next-line nodeBuiltinImport:off -- the SDK's spawn hook takes Node streams.
import { PassThrough } from 'node:stream'
import { query } from '@anthropic-ai/claude-agent-sdk'
import {
  BackgroundTasksChanged,
  type OutboundMessage,
  SlashCommandsWarming
} from '@dia-plugin/dia-agent-adapters/session'
import { assert, describe, it } from '@effect/vitest'
import { Duration, Effect, Option } from 'effect'
import { TestClock } from 'effect/testing'
import { makeTaskUrlEmitter } from './task-urls'

const shell = { taskId: 'b1', description: 'Start the dev server', kind: 'command' as const }
const subagent = { taskId: 'a1', description: 'Review the diff', kind: 'other' as const }

const setup = Effect.gen(function* () {
  const emitted: Array<OutboundMessage> = []
  const outputs = new Map<string, string>()
  const reads: Array<string> = []
  const emit = yield* makeTaskUrlEmitter({
    emit: (message) => Effect.sync(() => void emitted.push(message)),
    readOutput: (taskId) =>
      Effect.sync(() => {
        reads.push(taskId)
        return Option.fromUndefinedOr(outputs.get(taskId))
      })
  })
  const report = (...tasks: (typeof BackgroundTasksChanged.Type)['tasks']) =>
    emit(BackgroundTasksChanged.make({ tasks }))
  const poll = TestClock.adjust(Duration.seconds(2))
  const urls = () => {
    const last = emitted.filter((message) => message._tag === 'BackgroundTasksChanged').at(-1)
    return last?.tasks.flatMap((task) => task.urls ?? []) ?? []
  }
  return { emit, emitted, outputs, reads, report, poll, urls }
})

const urlsPrinted = Effect.fnUntraced(function* (output: string) {
  const { outputs, report, poll, urls } = yield* setup
  outputs.set('b1', output)
  yield* report(shell)
  yield* poll
  return urls()
})

describe('makeTaskUrlEmitter', () => {
  const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]> = [
    ['a plain URL', 'Local: http://localhost:5173/\n', ['http://localhost:5173/']],
    [
      'a URL with colour codes around the port',
      'Local: \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n',
      ['http://localhost:5173/']
    ],
    ['the IPv4 wildcard', 'Serving on http://0.0.0.0:8000/\n', ['http://localhost:8000/']],
    ['the IPv6 wildcard', 'Serving on http://[::]:8000/\n', ['http://localhost:8000/']],
    ['a trailing full stop', 'listening on http://127.0.0.1:3000.\n', ['http://127.0.0.1:3000/']],
    ['a bracketed URL', 'ready (http://localhost:3000)\n', ['http://localhost:3000/']],
    ['the IPv6 loopback with no port', 'at http://[::1]\n', ['http://[::1]/']],
    ['a URL in square brackets', 'ready [http://localhost:3000]\n', ['http://localhost:3000/']],
    ['a bracketed IPv6 loopback', '[at http://[::1]].\n', ['http://[::1]/']],
    ['a URL in Markdown bold', '**http://localhost:3000**\n', ['http://localhost:3000/']],
    ['a URL against a table border', '|http://localhost:3000|\n', ['http://localhost:3000/']],
    ['a network address', 'Network: http://192.168.1.5:5173/\n', []],
    ['a remote API', 'GET https://api.example.com/users\n', []],
    [
      'a second path on the same server',
      'Local: http://localhost:5173/\nDevTools: http://localhost:5173/__devtools__/\n',
      ['http://localhost:5173/']
    ],
    [
      'two servers from one command',
      'web http://localhost:5173/\napi http://localhost:4000/\n',
      ['http://localhost:5173/', 'http://localhost:4000/']
    ],
    ['a line that is still being written', 'Local: http://localhost:51', []]
  ]

  for (const [name, output, expected] of cases) {
    it.effect(`reads ${name}`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* urlsPrinted(output), [...expected])
      })
    )
  }

  it.effect('reads a URL with a long run of punctuation inside it without stalling', () =>
    Effect.gen(function* () {
      const url = `http://localhost:1/${'.'.repeat(100_000)}a`
      assert.deepStrictEqual(yield* urlsPrinted(`${url}\n`), [url])
    })
  )

  it.effect('passes other messages through unchanged', () =>
    Effect.gen(function* () {
      const { emit, emitted } = yield* setup
      const warming = SlashCommandsWarming.make({ active: true })
      yield* emit(warming)
      assert.deepStrictEqual(emitted, [warming])
    })
  )

  it.effect('reads no output for a task that runs no command', () =>
    Effect.gen(function* () {
      const { report, poll, reads } = yield* setup
      yield* report(subagent)
      yield* poll
      assert.deepStrictEqual(reads, [])
    })
  )

  it.effect('keeps a URL that has left the readable output', () =>
    Effect.gen(function* () {
      const { outputs, report, poll, urls } = yield* setup
      outputs.set('b1', 'Local: http://localhost:5173/\n')
      yield* report(shell)
      yield* poll
      outputs.set('b1', 'GET /index.html 200\n')
      yield* poll
      yield* report(shell, subagent)
      assert.deepStrictEqual(urls(), ['http://localhost:5173/'])
    })
  )

  it.effect('emits nothing while the URLs are unchanged', () =>
    Effect.gen(function* () {
      const { outputs, report, poll, emitted } = yield* setup
      outputs.set('b1', 'Local: http://localhost:5173/\n')
      yield* report(shell)
      yield* poll
      yield* poll
      assert.strictEqual(emitted.length, 2)
    })
  )

  it.effect('stops reporting a URL once its task has ended', () =>
    Effect.gen(function* () {
      const { outputs, report, poll, urls, reads } = yield* setup
      outputs.set('b1', 'Local: http://localhost:5173/\n')
      yield* report(shell)
      yield* poll
      yield* report()
      const readsAtEnd = reads.length
      yield* poll
      assert.deepStrictEqual(urls(), [])
      assert.strictEqual(reads.length, readsAtEnd)
    })
  )

  it('relies on a getTaskOutput method the SDK does not declare', () => {
    const session = query({
      prompt: (async function* () {})(),
      options: {
        pathToClaudeCodeExecutable: 'claude',
        spawnClaudeCodeProcess: () => ({
          stdin: new PassThrough(),
          stdout: new PassThrough(),
          killed: false,
          exitCode: null,
          kill: () => true,
          on: () => {},
          once: () => {},
          off: () => {}
        })
      }
    })
    assert.isFunction(Reflect.get(session, 'getTaskOutput'))
    session.close()
  })
})
