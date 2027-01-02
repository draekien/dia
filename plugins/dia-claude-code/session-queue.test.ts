// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test yields to Node's event loop so the plugin's non-Effect callbacks run.
import { setImmediate } from 'node:timers/promises'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  type AgentSessionOptions,
  SessionFailed,
  SessionNotFound
} from '@dia-plugin/dia-agent-adapters/backend'
import type { SessionId } from '@dia-plugin/dia-agent-adapters/session'
import {
  ContentAttachment,
  IssueAttachment,
  type OutboundMessage,
  PathAttachment,
  RewindFailed,
  type SessionToolOptions
} from '@dia-plugin/dia-agent-adapters/session'
import type { SessionAdditions } from '@dia-plugin/dia-meta/contract'
import type { PaneConfig } from '@dia-plugin/dia-workspace/workspace'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Exit, Option, Queue, Scope } from 'effect'
import { vi } from 'vitest'
import {
  type ClaudeInstall,
  NOT_INSTALLED_REASON,
  overrideUnrunnableReason
} from './claude-install'
import { openClaudeCodeSession } from './session'

interface FakeQuery {
  readonly options: Options
  readonly delivered: Array<SDKUserMessage>
  interrupts: number
  readonly models: Array<string | undefined>
  readonly flagSettings: Array<unknown>
  readonly emit: (message: SDKMessage | 'end') => void
  readonly fail: (error: Error) => void
}

const NO_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0
}

const sdk = vi.hoisted(() => ({ queries: [] as Array<FakeQuery> }))

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const original = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  const fakeQuery = ({
    prompt,
    options
  }: {
    prompt: AsyncIterable<SDKUserMessage>
    options: Options
  }) => {
    const pending = Effect.runSync(Queue.unbounded<SDKMessage | 'end' | Error>())
    const record: FakeQuery = {
      options,
      delivered: [],
      interrupts: 0,
      models: [],
      flagSettings: [],
      emit: (message) => {
        Queue.offerUnsafe(pending, message)
      },
      fail: (error) => {
        Queue.offerUnsafe(pending, error)
      }
    }
    sdk.queries.push(record)
    let closed = false
    void (async () => {
      for await (const message of prompt) {
        if (closed) break
        record.delivered.push(message)
      }
    })()
    const next = async (): Promise<IteratorResult<SDKMessage>> => {
      const message = await Effect.runPromise(Queue.take(pending))
      if (closed || message === 'end') return { done: true, value: undefined }
      if (message instanceof Error) throw message
      return { done: false, value: message }
    }
    return {
      [Symbol.asyncIterator]: () => ({
        next,
        return: () => Promise.resolve({ done: true as const, value: undefined })
      }),
      close: () => {
        closed = true
        Queue.offerUnsafe(pending, 'end')
      },
      supportedCommands: () => Promise.resolve([]),
      rewindFiles: () => Promise.resolve({ canRewind: true, filesChanged: [] }),
      interrupt: () => {
        record.interrupts += 1
        return Promise.resolve()
      },
      setPermissionMode: () => Promise.resolve(),
      setModel: (model?: string) => {
        record.models.push(model)
        return Promise.resolve()
      },
      applyFlagSettings: (settings: unknown) => {
        record.flagSettings.push(settings)
        return Promise.resolve()
      }
    }
  }
  return { ...original, query: fakeQuery, getSessionMessages: () => Promise.resolve([]) }
})

const config: PaneConfig = {
  paneId: '00000000-0000-0000-0000-000000000001',
  cwd: 'F:/Dev/dia-verify/queue',
  model: 'claude-sonnet-5',
  backend: 'dia-claude-code',
  thinkingLevel: 'off',
  permissionMode: 'default'
}

const success = { type: 'result', usage: NO_USAGE, subtype: 'success' } as unknown as SDKMessage
const noTurn = { ...success, num_turns: 0 } as SDKMessage
const oneTurn = { ...success, num_turns: 1 } as SDKMessage
const localCommand = { ...noTurn, local_command: 'cost' } as SDKMessage
const aborted = {
  type: 'result',
  usage: NO_USAGE,
  subtype: 'error_during_execution',
  errors: ['aborted']
} as unknown as SDKMessage

const settle = Effect.gen(function* () {
  for (let tick = 0; tick < 10; tick++) yield* Effect.promise(() => setImmediate())
})

const INSTALL_PATH = '/usr/local/bin/claude'

const installAt = (
  resolved: Option.Option<string>,
  override: Option.Option<string> = Option.none()
): ClaudeInstall => ({
  resolve: Effect.succeed(resolved),
  override: Effect.succeed(override),
  setOverride: () => Effect.void
})

const nothingAdded: SessionAdditions = { systemPromptAppend: '', pluginPaths: [] }

const openWith = Effect.fnUntraced(function* (
  resume: Option.Option<SessionId>,
  additions: SessionAdditions & Partial<Pick<AgentSessionOptions, 'tools'>> = nothingAdded
) {
  sdk.queries.length = 0
  const emitted: Array<OutboundMessage> = []
  const startupFailures: Array<string> = []
  const observed: Array<SDKMessage> = []
  const session = yield* openClaudeCodeSession(
    {
      config,
      resume,
      emit: (message) => Effect.sync(() => emitted.push(message)),
      tools: Option.none(),
      ...additions
    },
    installAt(Option.some(INSTALL_PATH)),
    (reason) => Effect.sync(() => startupFailures.push(reason)),
    (message) => Effect.sync(() => observed.push(message)),
    () => Effect.void
  )
  const query = sdk.queries[0]
  assert.isDefined(query)
  const endTurn = (result: SDKMessage = success) =>
    Effect.sync(() => query.emit(result)).pipe(Effect.andThen(settle))
  return { session, emitted, query, endTurn, startupFailures, observed }
})

const open = openWith(Option.none())

const texts = (query: FakeQuery) => query.delivered.map((message) => message.message.content)

const tags = (emitted: ReadonlyArray<OutboundMessage>) =>
  emitted.map((message) => message._tag).filter((tag) => !tag.startsWith('SlashCommands'))

const lastQueue = (emitted: ReadonlyArray<OutboundMessage>) =>
  emitted.filter((message) => message._tag === 'MessageQueueChanged').at(-1)

describe('message queue', () => {
  it.effect('sends a message at once when no turn is running', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open

      yield* session.sendText('first', 'queue')
      yield* settle

      assert.deepStrictEqual(texts(query), ['first'])
      assert.deepStrictEqual(tags(emitted), ['UserMessagesSent'])
    })
  )

  it.effect('holds a queued message while the turn runs, without interrupting it', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open
      yield* session.sendText('first', 'queue')

      yield* session.sendText('second', 'queue')
      yield* settle

      assert.deepStrictEqual(texts(query), ['first'])
      assert.strictEqual(query.interrupts, 0)
      const queue = lastQueue(emitted)
      assert.deepStrictEqual(
        queue?._tag === 'MessageQueueChanged' ? queue.queued.map((m) => m.text) : [],
        ['second']
      )
    })
  )

  it.effect('sends every queued message as one turn when the turn ends', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('second', 'queue')
      yield* session.sendText('third', 'queue')

      yield* endTurn()

      assert.deepStrictEqual(texts(query), ['first', 'second', 'third'])
      assert.deepStrictEqual(
        query.delivered.map((message) => message.shouldQuery),
        [undefined, false, undefined]
      )
      assert.deepStrictEqual(tags(emitted).slice(-3), [
        'TurnCompleted',
        'MessageQueueChanged',
        'UserMessagesSent'
      ])
    })
  )

  it.effect('does not report the result of a message that starts no turn as a turn end', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('second', 'queue')
      yield* session.sendText('third', 'queue')
      yield* endTurn()
      const turnEnds = () => tags(emitted).filter((tag) => tag === 'TurnCompleted').length

      yield* endTurn(noTurn)
      assert.strictEqual(turnEnds(), 1)

      yield* endTurn(oneTurn)
      assert.strictEqual(turnEnds(), 2)
      yield* session.sendText('fourth', 'queue')
      yield* settle
      assert.deepStrictEqual(texts(query).at(-1), 'fourth')
    })
  )

  const openBatch = Effect.fnUntraced(function* (queued: ReadonlyArray<string>) {
    const pane = yield* open
    yield* pane.session.sendText('first', 'queue')
    for (const text of queued) yield* pane.session.sendText(text, 'queue')
    yield* pane.endTurn(oneTurn)
    const turnEnds = () => tags(pane.emitted).filter((tag) => tag === 'TurnCompleted').length
    return { ...pane, turnEnds }
  })

  it.effect('ends the turn when Claude merged held messages into fewer empty results', () =>
    Effect.gen(function* () {
      const { endTurn, turnEnds } = yield* openBatch(['second', 'third', 'fourth', 'fifth'])

      yield* endTurn(noTurn)
      yield* endTurn(noTurn)
      yield* endTurn(oneTurn)

      assert.strictEqual(turnEnds(), 2)
    })
  )

  it.effect('ends a later turn that needs no model call after results were merged', () =>
    Effect.gen(function* () {
      const { session, endTurn, turnEnds } = yield* openBatch([
        'second',
        'third',
        'fourth',
        'fifth'
      ])
      yield* endTurn(noTurn)
      yield* endTurn(oneTurn)

      yield* session.sendText('/unknown', 'queue')
      yield* settle
      yield* endTurn(noTurn)

      assert.strictEqual(turnEnds(), 3)
    })
  )

  it.effect('ends a batch whose last message is a command that Claude answers itself', () =>
    Effect.gen(function* () {
      const { endTurn, turnEnds } = yield* openBatch(['second', 'third', '/cost'])

      yield* endTurn(noTurn)
      yield* endTurn(localCommand)

      assert.strictEqual(turnEnds(), 2)
    })
  )

  it.effect('sends the edited text of a queued message and never a removed one', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('second', 'queue')
      yield* session.sendText('third', 'queue')
      const queue = lastQueue(emitted)
      assert.isTrue(queue?._tag === 'MessageQueueChanged')
      const [second, third] = queue?._tag === 'MessageQueueChanged' ? queue.queued : []

      yield* session.editQueuedText(second.id, 'second, edited')
      yield* session.removeQueuedText(third.id)
      yield* endTurn()

      assert.deepStrictEqual(texts(query), ['first', 'second, edited'])
    })
  )

  it.effect('steers: interrupts once, ends the turn cleanly and sends the steer alone', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')

      yield* session.sendText('steer', 'steer')
      yield* settle
      assert.strictEqual(query.interrupts, 1)
      assert.deepStrictEqual(texts(query), ['first'])

      yield* endTurn(aborted)
      assert.isFalse(tags(emitted).includes('TurnErrored'))
      assert.deepStrictEqual(texts(query), ['first', 'steer'])

      yield* endTurn()
      assert.deepStrictEqual(texts(query), ['first', 'steer', 'queued'])
    })
  )

  it.effect('sends a queued message now: interrupts once and runs it before the rest', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('later', 'queue')
      yield* session.sendText('now', 'queue')
      const queue = lastQueue(emitted)
      const now = queue?._tag === 'MessageQueueChanged' ? queue.queued[1] : undefined
      assert.strictEqual(now?.text, 'now')

      yield* session.sendQueuedNow(now?.id ?? '')
      yield* settle
      assert.strictEqual(query.interrupts, 1)
      const after = lastQueue(emitted)
      assert.deepStrictEqual(
        after?._tag === 'MessageQueueChanged' ? after.queued.map((m) => m.text) : [],
        ['later']
      )

      yield* endTurn(aborted)
      assert.isFalse(tags(emitted).includes('TurnErrored'))
      assert.deepStrictEqual(texts(query), ['first', 'now'])

      yield* endTurn()
      assert.deepStrictEqual(texts(query), ['first', 'now', 'later'])
    })
  )

  it.effect('suppresses a steered abort that follows the result of a silent message', () =>
    Effect.gen(function* () {
      const { session, emitted, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('second', 'queue')
      yield* session.sendText('third', 'queue')
      yield* endTurn()

      yield* session.sendText('steer', 'steer')
      yield* endTurn(noTurn)
      yield* endTurn(aborted)

      assert.isFalse(tags(emitted).includes('TurnErrored'))
    })
  )

  it.effect('sends the queue once the stopped turn ends', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')

      yield* session.interrupt()
      yield* settle
      assert.deepStrictEqual(texts(query), ['first'])
      yield* endTurn(aborted)

      assert.isFalse(tags(emitted).includes('TurnErrored'))
      assert.deepStrictEqual(texts(query), ['first', 'queued'])
    })
  )

  it.effect('holds the queue after a failed turn', () =>
    Effect.gen(function* () {
      const { session, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')

      yield* endTurn(aborted)

      assert.deepStrictEqual(texts(query), ['first'])
      assert.deepStrictEqual((yield* session.messageQueue).held, true)
    })
  )

  it.effect('empties the queue when the session ends', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')

      query.emit('end')
      yield* settle

      const queue = lastQueue(emitted)
      assert.isTrue(queue?._tag === 'MessageQueueChanged' && queue.queued.length === 0)
      assert.deepStrictEqual((yield* session.messageQueue).queued, [])
    })
  )
})

describe('turn hold', () => {
  const hold = (session: { readonly holdTurns: Effect.Effect<void, never, Scope.Scope> }) =>
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* session.holdTurns.pipe(Scope.provide(scope))
      return scope
    })

  it.effect(
    'sends nothing while held, and sends the queue as one turn when the last hold closes',
    () =>
      Effect.gen(function* () {
        const { session, query } = yield* open
        const first = yield* hold(session)
        const second = yield* hold(session)
        yield* session.sendText('first', 'queue')
        yield* session.sendText('second', 'steer')
        yield* settle

        yield* Scope.close(first, Exit.void)
        yield* settle
        const afterFirstRelease = texts(query)
        yield* Scope.close(second, Exit.void)
        yield* settle

        assert.deepStrictEqual(afterFirstRelease, [])
        assert.deepStrictEqual(texts(query), ['first', 'second'])
      })
  )

  it.effect('reports the queue paused while held and not paused once released', () =>
    Effect.gen(function* () {
      const { session, emitted } = yield* open
      const held = yield* hold(session)
      yield* session.sendText('first', 'queue')
      yield* settle
      const whileHeld = yield* session.messageQueue

      yield* Scope.close(held, Exit.void)
      yield* settle

      assert.deepStrictEqual(whileHeld, {
        queued: [whileHeld.queued[0]],
        held: true,
        paused: true
      })
      const last = lastQueue(emitted)
      assert.isTrue(last?._tag === 'MessageQueueChanged' && !last.paused)
    })
  )
})

describe('model change', () => {
  it.effect('applies a new model when the next turn is sent and marks it before that turn', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open

      yield* session.setModel('claude-opus-5')
      yield* session.sendText('first', 'queue')
      yield* settle

      assert.deepStrictEqual(query.models, ['claude-opus-5'])
      assert.deepStrictEqual(tags(emitted), ['ModelChanged', 'UserMessagesSent'])
    })
  )

  it.effect('lets a running turn finish on its model and switches at the next turn', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* settle

      yield* session.setModel('claude-opus-5')
      yield* settle
      const modelsDuringTurn = [...query.models]
      yield* endTurn()
      yield* session.sendText('second', 'queue')
      yield* settle

      assert.deepStrictEqual(modelsDuringTurn, [])
      assert.deepStrictEqual(query.models, ['claude-opus-5'])
      assert.deepStrictEqual(tags(emitted), [
        'UserMessagesSent',
        'TurnCompleted',
        'ModelChanged',
        'UserMessagesSent'
      ])
    })
  )

  it.effect('does nothing when the chosen model is the one in use', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open

      yield* session.setModel(config.model)
      yield* session.sendText('first', 'queue')
      yield* settle

      assert.deepStrictEqual(query.models, [])
      assert.deepStrictEqual(tags(emitted), ['UserMessagesSent'])
    })
  )

  it.effect('applies a model once, not again on the turn after', () =>
    Effect.gen(function* () {
      const { session, query, endTurn } = yield* open
      yield* session.setModel('claude-opus-5')
      yield* session.sendText('first', 'queue')
      yield* settle
      yield* endTurn()

      yield* session.sendText('second', 'queue')
      yield* settle

      assert.deepStrictEqual(query.models, ['claude-opus-5'])
    })
  )
})

describe('install', () => {
  it.effect('starts its query on the resolved install path', () =>
    Effect.gen(function* () {
      const { query } = yield* open

      assert.strictEqual(query.options.pathToClaudeCodeExecutable, INSTALL_PATH)
      assert.strictEqual(query.options.env?.CLAUDE_CODE_STARTUP_FAILURE_RESULTS, '1')
    })
  )

  it.effect('passes each SDK message of the session to the observer', () =>
    Effect.gen(function* () {
      const { session, endTurn, observed } = yield* open
      yield* session.sendText('first', 'queue')
      yield* settle

      yield* endTurn()

      assert.deepStrictEqual(observed, [success])
    })
  )

  it.effect('reports a known startup failure from the result', () =>
    Effect.gen(function* () {
      const { session, endTurn, startupFailures } = yield* open
      yield* session.sendText('first', 'queue')
      yield* settle

      yield* endTurn({
        type: 'result',
        usage: NO_USAGE,
        subtype: 'error_during_execution',
        errors: ['Claude Code is too old'],
        startup_failure_reason: 'cli_version_too_old'
      } as unknown as SDKMessage)

      assert.deepStrictEqual(startupFailures, ['cli_version_too_old'])
    })
  )

  it.effect('ends at once without a query when no install is found', () =>
    Effect.gen(function* () {
      sdk.queries.length = 0
      const session = yield* openClaudeCodeSession(
        {
          config,
          resume: Option.none(),
          emit: () => Effect.void,
          systemPromptAppend: '',
          pluginPaths: [],
          tools: Option.none()
        },
        installAt(Option.none()),
        () => Effect.void,
        () => Effect.void,
        () => Effect.void
      )

      assert.deepStrictEqual(
        yield* session.ended,
        SessionFailed.make({ reason: NOT_INSTALLED_REASON })
      )
      assert.strictEqual(sdk.queries.length, 0)
    })
  )

  it.effect('reports a rewind as failed when no install is found', () =>
    Effect.gen(function* () {
      const emitted: Array<OutboundMessage> = []
      const session = yield* openClaudeCodeSession(
        {
          config,
          resume: Option.none(),
          emit: (message) => Effect.sync(() => void emitted.push(message)),
          systemPromptAppend: '',
          pluginPaths: [],
          tools: Option.none()
        },
        installAt(Option.none()),
        () => Effect.void,
        () => Effect.void,
        () => Effect.void
      )

      yield* session.rewindToCheckpoint('turn-2', undefined)

      assert.deepStrictEqual(emitted, [
        RewindFailed.make({ messageUuid: 'turn-2', cause: 'NoLiveSession' })
      ])
    })
  )

  it.effect('names the stored override when it cannot be run', () =>
    Effect.gen(function* () {
      const session = yield* openClaudeCodeSession(
        {
          config,
          resume: Option.none(),
          emit: () => Effect.void,
          systemPromptAppend: '',
          pluginPaths: [],
          tools: Option.none()
        },
        installAt(Option.none(), Option.some('D:\\claude.cmd')),
        () => Effect.void,
        () => Effect.void,
        () => Effect.void
      )

      assert.deepStrictEqual(
        yield* session.ended,
        SessionFailed.make({ reason: overrideUnrunnableReason('D:\\claude.cmd') })
      )
    })
  )
})

describe('parked turn', () => {
  const rejected = {
    type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected', resetsAt: 1_700_000_000 }
  } as unknown as SDKMessage

  const refuseTurn = (query: FakeQuery) => Effect.sync(() => query.emit(rejected))

  it.effect('ends a refused turn as parked and holds the queue', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')

      yield* refuseTurn(query)
      yield* endTurn(aborted)

      assert.isTrue(tags(emitted).includes('TurnParked'))
      assert.isFalse(tags(emitted).includes('TurnErrored'))
      assert.deepStrictEqual(texts(query), ['first'])
      assert.deepStrictEqual((yield* session.messageQueue).held, true)
    })
  )

  it.effect('resumes with continue first and sends the held queue after that turn', () =>
    Effect.gen(function* () {
      const { session, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')
      yield* session.sendText('queued', 'queue')
      yield* refuseTurn(query)
      yield* endTurn(aborted)

      yield* session.resume
      yield* settle
      assert.deepStrictEqual(texts(query), ['first', 'continue'])

      yield* endTurn()
      assert.deepStrictEqual(texts(query), ['first', 'continue', 'queued'])
    })
  )

  it.effect('ignores a resume while a turn is running', () =>
    Effect.gen(function* () {
      const { session, query } = yield* open
      yield* session.sendText('first', 'queue')

      yield* session.resume
      yield* settle

      assert.deepStrictEqual(texts(query), ['first'])
    })
  )

  it.effect('ends a refused turn the user stopped as a clean turn end', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      yield* session.sendText('first', 'queue')

      yield* session.interrupt()
      yield* refuseTurn(query)
      yield* endTurn(aborted)

      assert.isFalse(tags(emitted).includes('TurnParked'))
      assert.isTrue(tags(emitted).includes('TurnCompleted'))
    })
  )
})

describe('missing session', () => {
  const missingId = '9c376084-48c1-4e74-b886-7915ef2993db' as SessionId
  const notFound = (turns = 0) =>
    ({
      type: 'result',
      usage: NO_USAGE,
      subtype: 'error_during_execution',
      is_error: true,
      num_turns: turns,
      errors: [`No conversation found with session ID: ${missingId}`]
    }) as unknown as SDKMessage
  const thrown = new Error(
    `Claude Code returned an error result: No conversation found with session ID: ${missingId}`
  )

  it.effect('ends as not found, without a turn error, when the resumed conversation is gone', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* openWith(Option.some(missingId))

      query.emit(notFound())
      query.fail(thrown)

      assert.deepStrictEqual(yield* session.ended, SessionNotFound.make({ sessionId: missingId }))
      assert.isFalse(tags(emitted).includes('TurnErrored'))
    })
  )

  it.effect('ends as not found when the stream completes after the not-found result', () =>
    Effect.gen(function* () {
      const { session, query } = yield* openWith(Option.some(missingId))

      query.emit(notFound())
      query.emit('end')

      assert.deepStrictEqual(yield* session.ended, SessionNotFound.make({ sessionId: missingId }))
    })
  )

  it.effect('ends as failed, with a turn error, when the session was not resumed', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open

      query.emit(notFound())
      query.fail(thrown)

      assert.strictEqual((yield* session.ended)._tag, 'SessionFailed')
      assert.isTrue(tags(emitted).includes('TurnErrored'))
    })
  )

  it.effect('ends as failed, with a turn error, when the result ran a turn', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* openWith(Option.some(missingId))

      query.emit(notFound(1))
      query.fail(thrown)

      assert.strictEqual((yield* session.ended)._tag, 'SessionFailed')
      assert.isTrue(tags(emitted).includes('TurnErrored'))
    })
  )

  it.effect('ends as failed with the rendered error for any other failure', () =>
    Effect.gen(function* () {
      const { session, query } = yield* openWith(Option.some(missingId))

      query.fail(new Error('socket closed'))

      const end = yield* session.ended
      assert.strictEqual(end._tag, 'SessionFailed')
      assert.include(end._tag === 'SessionFailed' ? end.reason : '', 'Error: socket closed')
    })
  )

  it.effect(
    'ends as not found when a thinking-level restart resumes a conversation that is gone',
    () =>
      Effect.gen(function* () {
        const { session } = yield* openWith(Option.some(missingId))
        yield* session.setThinkingLevel('high')
        yield* session.sendText('first', 'queue')
        yield* settle
        const restarted = sdk.queries[1]
        assert.isDefined(restarted)
        assert.strictEqual(restarted.options.resume, missingId)

        restarted.emit(notFound())
        restarted.fail(thrown)

        assert.deepStrictEqual(yield* session.ended, SessionNotFound.make({ sessionId: missingId }))
      })
  )

  it.effect(
    'ends as failed, with a turn error, when a rewind reports the conversation not found',
    () =>
      Effect.gen(function* () {
        const { session, emitted } = yield* openWith(Option.some(missingId))
        yield* session.rewindToCheckpoint('turn-2', 'reply-1')
        const forked = sdk.queries[1]
        assert.isDefined(forked)
        assert.strictEqual(forked.options.resumeSessionAt, 'reply-1')

        forked.emit(notFound())
        forked.fail(thrown)

        assert.strictEqual((yield* session.ended)._tag, 'SessionFailed')
        assert.isTrue(tags(emitted).includes('TurnErrored'))
      })
  )
})

describe('session additions', () => {
  const additions: SessionAdditions = {
    systemPromptAppend: 'Prefer rg over grep.',
    pluginPaths: ['F:/dia/meta/repo/plugin']
  }

  it.effect('passes the append and plugin paths to the query', () =>
    Effect.gen(function* () {
      const { query } = yield* openWith(Option.none(), additions)

      assert.deepStrictEqual(query.options.systemPrompt, {
        type: 'preset',
        preset: 'claude_code',
        append: 'Prefer rg over grep.'
      })
      assert.deepStrictEqual(query.options.plugins, [
        { type: 'local', path: 'F:/dia/meta/repo/plugin' }
      ])
      assert.isUndefined(query.options.settingSources)
    })
  )

  it.effect('keeps the same append and plugin paths when a thinking change restarts it', () =>
    Effect.gen(function* () {
      const resumed = '4f1b2c3d-0000-4000-8000-000000000016' as SessionId
      const { session, query } = yield* openWith(Option.some(resumed), additions)

      yield* session.setThinkingLevel('high')
      yield* session.sendText('first', 'queue')
      yield* settle
      const restarted = sdk.queries[1]

      assert.isDefined(restarted)
      assert.deepStrictEqual(restarted.options.systemPrompt, query.options.systemPrompt)
      assert.deepStrictEqual(restarted.options.plugins, query.options.plugins)
    })
  )
})

describe('session tool options', () => {
  const toolOptions: SessionToolOptions = {
    permissions: { allow: ['Read'], ask: ['Bash(git status*)'], deny: ['Bash(git push *)'] },
    mcpServers: { docs: { type: 'http', url: 'https://docs.example/mcp', headers: {} } },
    skills: ['dia-meta:plan']
  }
  const withTools = { ...nothingAdded, tools: Option.some(toolOptions) }

  it.effect('passes the permission rules and MCP servers to the query', () =>
    Effect.gen(function* () {
      const { query } = yield* openWith(Option.none(), withTools)

      assert.includeMembers(query.options.allowedTools ?? [], ['Read'])
      assert.deepStrictEqual(query.options.disallowedTools, ['Bash(git push *)'])
      assert.deepStrictEqual(query.options.settings, {
        permissions: { ask: ['Bash(git status*)'] }
      })
      assert.deepStrictEqual(query.options.mcpServers, {
        docs: { type: 'http', url: 'https://docs.example/mcp', headers: {} }
      })
      assert.deepStrictEqual(query.options.skills, ['dia-meta:plan'])
    })
  )

  it.effect('keeps the permission rules and MCP servers when a thinking change restarts it', () =>
    Effect.gen(function* () {
      const resumed = '4f1b2c3d-0000-4000-8000-000000000017' as SessionId
      const { session, query } = yield* openWith(Option.some(resumed), withTools)

      yield* session.setThinkingLevel('high')
      yield* session.sendText('first', 'queue')
      yield* settle
      const restarted = sdk.queries[1]

      assert.isDefined(restarted)
      assert.deepStrictEqual(restarted.options.allowedTools, query.options.allowedTools)
      assert.deepStrictEqual(restarted.options.disallowedTools, ['Bash(git push *)'])
      assert.deepStrictEqual(restarted.options.settings, query.options.settings)
      assert.deepStrictEqual(restarted.options.mcpServers, query.options.mcpServers)
    })
  )
})

describe('attachments', () => {
  const existingFile = `${process.cwd()}/package.json`
  const image = ContentAttachment.make({ name: 'shot.png', mediaType: 'image/png', data: 'iVBOR' })

  it.effect('sends path attachments as path lines and images as image blocks', () =>
    Effect.gen(function* () {
      const { session, query } = yield* open

      yield* session.sendText('look at these', 'queue', [
        PathAttachment.make({ path: existingFile, kind: 'file' }),
        image
      ])
      yield* settle

      assert.deepStrictEqual(texts(query), [
        [
          { type: 'text', text: `look at these\n\n${existingFile}` },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR' } }
        ]
      ])
    })
  )

  it.effect('marks a path that does not exist as missing and still sends it', () =>
    Effect.gen(function* () {
      const { session, emitted, query } = yield* open
      const gone = `${config.cwd}/gone.txt`

      yield* session.sendText('', 'queue', [PathAttachment.make({ path: gone, kind: 'file' })])
      yield* settle

      assert.deepStrictEqual(texts(query), [gone])
      const sent = emitted.find((message) => message._tag === 'UserMessagesSent')
      assert.deepStrictEqual(
        sent?._tag === 'UserMessagesSent' ? sent.messages[0]?.attachments : undefined,
        [PathAttachment.make({ path: gone, kind: 'file', missing: true })]
      )
    })
  )

  it.effect(
    'sends an issue attachment as text and reports it unchanged without reading a path',
    () =>
      Effect.gen(function* () {
        const { session, emitted, query } = yield* open
        const issue = IssueAttachment.make({
          adapter: 'dia-github-issues',
          id: '412',
          key: '#412',
          title: 'Crash on resume',
          url: 'https://github.com/o/r/issues/412',
          labels: [],
          body: 'It throws.',
          comments: [],
          truncated: false
        })

        yield* session.sendText('fix it', 'queue', [issue])
        yield* settle

        assert.deepStrictEqual(texts(query), [
          'fix it\n\nIssue #412 Crash on resume https://github.com/o/r/issues/412\n\nIt throws.'
        ])
        const sent = emitted.find((message) => message._tag === 'UserMessagesSent')
        assert.deepStrictEqual(
          sent?._tag === 'UserMessagesSent' ? sent.messages[0]?.attachments : undefined,
          [issue]
        )
        assert.deepStrictEqual(query.flagSettings, [])
      })
  )

  it.effect('adds the directory of a path outside the working directory once', () =>
    Effect.gen(function* () {
      const { session, query, endTurn } = yield* open
      const outside = PathAttachment.make({ path: existingFile, kind: 'file' })

      yield* session.sendText('first', 'queue', [outside])
      yield* endTurn()
      yield* session.sendText('second', 'queue', [outside])
      yield* settle

      assert.deepStrictEqual(query.flagSettings, [
        { permissions: { additionalDirectories: [process.cwd()] } }
      ])
    })
  )

  it.effect('leaves the directories alone for a path inside the working directory', () =>
    Effect.gen(function* () {
      const { session, query } = yield* open

      yield* session.sendText('inside', 'queue', [
        PathAttachment.make({ path: `${config.cwd}/src`, kind: 'directory' })
      ])
      yield* settle

      assert.deepStrictEqual(query.flagSettings, [])
    })
  )
})

describe('background subagent', () => {
  const AGENT_CALL = 'toolu_agent'

  const streamEvent = (event: Record<string, unknown>) =>
    ({ type: 'stream_event', parent_tool_use_id: null, event }) as unknown as SDKMessage

  const launchInBackground: ReadonlyArray<SDKMessage> = [
    streamEvent({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: AGENT_CALL, name: 'Agent', input: {} }
    }),
    streamEvent({
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: '{"description":"Wait and echo"}'
      }
    }),
    streamEvent({ type: 'content_block_stop', index: 0 }),
    {
      type: 'user',
      parent_tool_use_id: null,
      tool_use_result: { status: 'async_launched' },
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: AGENT_CALL, content: 'Launched.' }]
      }
    } as unknown as SDKMessage
  ]

  const agentCompletions = (emitted: ReadonlyArray<OutboundMessage>) =>
    emitted.filter(
      (message) => message._tag === 'ToolCallCompleted' && message.toolCallId === AGENT_CALL
    )

  it.effect('settles a background subagent’s call when the Claude Code process ends', () =>
    Effect.gen(function* () {
      const { session, emitted, query, endTurn } = yield* open
      for (const message of launchInBackground) query.emit(message)
      yield* endTurn()
      const afterTurn = agentCompletions(emitted).length

      query.fail(new Error('socket closed'))
      yield* session.ended

      assert.deepStrictEqual([afterTurn, agentCompletions(emitted).length], [0, 1])
    })
  )
})
