import { assert, describe, it } from '@effect/vitest'
import {
  Cause,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Logger,
  Predicate,
  Ref,
  Scope
} from 'effect'
import { TestClock } from 'effect/testing'
import { HookKey } from './hook-key'
import { makePluginHooks, type PluginHooks } from './plugin-hooks'

class Offline extends Data.TaggedError('Offline')<{ readonly message: string }> {}

const SaveHook = HookKey.make<string, string, Offline>('notes.save')
const CLOSE_LIMIT = Duration.seconds(30)

const makeHooks = () => makePluginHooks(CLOSE_LIMIT)

const saved = Effect.succeed('saved')

const messageOf = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) return `succeeded: ${String(exit.value)}`
  const error = Cause.squash(exit.cause)
  return Predicate.isError(error) ? error.message : String(error)
}

const recordRuns = (operation: Effect.Effect<string, Offline> = saved) => {
  const runs: Array<string> = []
  return {
    runs,
    operation: Effect.suspend(() => {
      runs.push('run')
      return operation
    })
  }
}

const recordLogs = () => {
  const failures: Array<Record<string, unknown>> = []
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel !== 'Error' || !Array.isArray(message)) return
    const fields = message.find((part) => Predicate.hasProperty(part, 'hook'))
    if (Predicate.isObject(fields)) failures.push({ ...fields })
  })
  return { failures, layer: Logger.layer([logger]) }
}

const tracing =
  (log: Array<string>, name: string) =>
  <A, E>(_input: string, next: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.sync(() => log.push(`${name} in`)).pipe(
      Effect.andThen(next),
      Effect.tap(() => Effect.sync(() => log.push(`${name} out`)))
    )

const openScope = Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))

const save = (hooks: PluginHooks, operation: Effect.Effect<string, Offline> = saved) =>
  hooks.runHook(SaveHook, 'note 1', operation)

const closeDuringCall = (hooks: PluginHooks, scope: Scope.Closeable) =>
  Effect.gen(function* () {
    const call = yield* Effect.forkChild(Effect.exit(save(hooks)), { startImmediately: true })
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), {
      startImmediately: true
    })
    return { call, closing }
  })

describe('running a hook', () => {
  it.effect('returns what the operation returns when nothing intercepts it', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* save(makeHooks()), 'saved')
    })
  )

  it.effect('passes the input to the interceptor and returns the result it changed', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      yield* hooks.interceptAs('audit')(SaveHook, (input, next) =>
        Effect.map(next, (result) => `${input} ${result}`)
      )

      assert.strictEqual(yield* save(hooks), 'note 1 saved')
    }).pipe(Effect.scoped)
  )

  it.effect('does not run the operation when an interceptor returns without next', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const { runs, operation } = recordRuns()
      yield* hooks.interceptAs('policy')(SaveHook, () => Effect.succeed('blocked'))

      assert.strictEqual(yield* save(hooks, operation), 'blocked')
      assert.deepStrictEqual(runs, [])
    }).pipe(Effect.scoped)
  )

  it.effect('runs the operation again each time next runs', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const attempts = yield* Ref.make(0)
      const operation = Ref.updateAndGet(attempts, (count) => count + 1).pipe(
        Effect.flatMap((count) =>
          count === 1
            ? Effect.fail(new Offline({ message: 'offline' }))
            : Effect.succeed(`saved on ${count}`)
        )
      )
      yield* hooks.interceptAs('retry')(SaveHook, (_input, next) =>
        Effect.retry(next, { times: 1 })
      )

      assert.strictEqual(yield* save(hooks, operation), 'saved on 2')
    }).pipe(Effect.scoped)
  )

  it.effect("returns the operation's typed failure through the interceptors", () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) => next)

      const failure = yield* save(hooks, Effect.fail(new Offline({ message: 'offline' }))).pipe(
        Effect.flip
      )

      assert.strictEqual(failure._tag, 'Offline')
    }).pipe(Effect.scoped)
  )

  it.effect('runs interceptors by order, then plugin name, then registration', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const log: Array<string> = []
      yield* hooks.interceptAs('zebra')(SaveHook, tracing(log, 'zebra'))
      yield* hooks.interceptAs('alpha')(SaveHook, tracing(log, 'alpha first'))
      yield* hooks.interceptAs('alpha')(SaveHook, tracing(log, 'alpha second'))
      yield* hooks.interceptAs('zebra')(SaveHook, tracing(log, 'outermost'), { order: -1 })

      yield* save(hooks)

      assert.deepStrictEqual(log, [
        'outermost in',
        'alpha first in',
        'alpha second in',
        'zebra in',
        'zebra out',
        'alpha second out',
        'alpha first out',
        'outermost out'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('leaves an interceptor of another hook out', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const DeleteHook = HookKey.make<string, string>('notes.delete')
      yield* hooks.interceptAs('policy')(DeleteHook, () => Effect.succeed('blocked'))

      assert.strictEqual(yield* save(hooks), 'saved')
    }).pipe(Effect.scoped)
  )

  it.effect('gives the operation the services of the caller', () =>
    Effect.gen(function* () {
      class Author extends Context.Service<Author, string>()('test/Author') {}
      const hooks = makeHooks()
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) => next)

      const result = yield* hooks
        .runHook(
          SaveHook,
          'note 1',
          Effect.map(Author, (author) => `saved by ${author}`)
        )
        .pipe(Effect.provideService(Author, 'Ada'))

      assert.strictEqual(result, 'saved by Ada')
    }).pipe(Effect.scoped)
  )

  it.effect("keeps the operation's resources open when an interceptor closes its scope", () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const released = yield* Ref.make(false)
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) => Effect.scoped(next))
      const operation = Effect.acquireRelease(saved, () => Ref.set(released, true))

      const releasedDuringCall = yield* Effect.scoped(
        Effect.andThen(hooks.runHook(SaveHook, 'note 1', operation), Ref.get(released))
      )

      assert.isFalse(releasedDuringCall)
      assert.isTrue(yield* Ref.get(released))
    }).pipe(Effect.scoped)
  )

  it.effect('interrupts the operation when the call is interrupted', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const started = yield* Deferred.make<void>()
      const interrupted = yield* Ref.make(false)
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) => next)
      const operation = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Ref.set(interrupted, true))
      )
      const call = yield* Effect.forkChild(save(hooks, operation))
      yield* Deferred.await(started)

      yield* Fiber.interrupt(call)

      assert.isTrue(yield* Ref.get(interrupted))
    }).pipe(Effect.scoped)
  )
})

describe('an interceptor that dies', () => {
  it.effect('fails the call, even when an outer interceptor catches the defect', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const logs = recordLogs()
      const { runs, operation } = recordRuns()
      yield* hooks.interceptAs('outer')(
        SaveHook,
        (_input, next) => Effect.catchDefect(next, () => Effect.succeed('hidden')),
        { order: -1 }
      )
      yield* hooks.interceptAs('policy')(SaveHook, () => Effect.die(new Error('policy bug')))

      const exit = yield* save(hooks, operation).pipe(Effect.exit, Effect.provide(logs.layer))

      assert.strictEqual(messageOf(exit), 'policy bug')
      assert.deepStrictEqual(runs, [])
      assert.deepStrictEqual(
        logs.failures.map(({ plugin, hook, operationRan }) => ({ plugin, hook, operationRan })),
        [{ plugin: 'policy', hook: 'notes.save', operationRan: false }]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('is logged as having run the operation when it dies after next', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const logs = recordLogs()
      yield* hooks.interceptAs('late')(SaveHook, (_input, next) =>
        Effect.andThen(next, Effect.die(new Error('late bug')))
      )

      const exit = yield* save(hooks).pipe(Effect.exit, Effect.provide(logs.layer))

      assert.strictEqual(messageOf(exit), 'late bug')
      assert.deepStrictEqual(
        logs.failures.map(({ operationRan }) => operationRan),
        [true]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('fails the call when the handler throws', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      yield* hooks.interceptAs('policy')(SaveHook, () => {
        throw new Error('thrown')
      })

      assert.strictEqual(messageOf(yield* Effect.exit(save(hooks))), 'thrown')
    }).pipe(Effect.scoped)
  )

  it.effect('is not blamed for a defect of the operation', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const logs = recordLogs()
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) => next)

      const exit = yield* save(hooks, Effect.die(new Error('disk bug'))).pipe(
        Effect.exit,
        Effect.provide(logs.layer)
      )

      assert.strictEqual(messageOf(exit), 'disk bug')
      assert.deepStrictEqual(logs.failures, [])
    }).pipe(Effect.scoped)
  )

  it.effect('is blamed for its own defect after it caught one of the operation', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const logs = recordLogs()
      yield* hooks.interceptAs('audit')(SaveHook, (_input, next) =>
        Effect.catchDefect(next, () => Effect.die(new Error('audit bug')))
      )

      const exit = yield* save(hooks, Effect.die(new Error('disk bug'))).pipe(
        Effect.exit,
        Effect.provide(logs.layer)
      )

      assert.strictEqual(messageOf(exit), 'audit bug')
      assert.deepStrictEqual(
        logs.failures.map(({ plugin }) => plugin),
        ['audit']
      )
    }).pipe(Effect.scoped)
  )
})

describe('closing the scope of an interceptor', () => {
  it.effect('removes the interceptor from later calls', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      yield* hooks
        .interceptAs('policy')(SaveHook, () => Effect.succeed('blocked'))
        .pipe(Scope.provide(scope))
      const before = yield* save(hooks)

      yield* Scope.close(scope, Exit.void)

      assert.deepStrictEqual([before, yield* save(hooks)], ['blocked', 'saved'])
    }).pipe(Effect.scoped)
  )

  it.effect('makes a call that already started skip an interceptor it has not entered', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      yield* hooks.interceptAs('outer')(
        SaveHook,
        (_input, next) => Effect.andThen(Scope.close(scope, Exit.void), next),
        { order: -1 }
      )
      yield* hooks
        .interceptAs('policy')(SaveHook, () => Effect.succeed('blocked'))
        .pipe(Scope.provide(scope))

      assert.strictEqual(yield* save(hooks), 'saved')
    }).pipe(Effect.scoped)
  )

  it.effect('does not wait for or end a call that is inside next', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      yield* hooks
        .interceptAs('audit')(SaveHook, (_input, next) => Effect.map(next, (text) => `${text}!`))
        .pipe(Scope.provide(scope))

      const result = yield* save(hooks, Effect.as(Scope.close(scope, Exit.void), 'reloaded'))

      assert.strictEqual(result, 'reloaded!')
    }).pipe(Effect.scoped)
  )

  it.effect('waits for a call in the own code of the handler to finish', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      const release = yield* Deferred.make<void>()
      yield* hooks
        .interceptAs('policy')(SaveHook, () => Effect.as(Deferred.await(release), 'checked'))
        .pipe(Scope.provide(scope))
      const { call, closing } = yield* closeDuringCall(hooks, scope)
      yield* TestClock.adjust(Duration.seconds(29))
      const closedEarly = closing.pollUnsafe() !== undefined

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(closing)

      assert.isFalse(closedEarly)
      assert.strictEqual(messageOf(yield* Fiber.join(call)), 'succeeded: checked')
    }).pipe(Effect.scoped)
  )

  it.effect('waits for own code that runs after next has returned', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      const release = yield* Deferred.make<void>()
      yield* hooks
        .interceptAs('audit')(SaveHook, (_input, next) =>
          Effect.tap(next, () => Deferred.await(release))
        )
        .pipe(Scope.provide(scope))
      const { call, closing } = yield* closeDuringCall(hooks, scope)
      yield* TestClock.adjust(Duration.seconds(1))
      const closedEarly = closing.pollUnsafe() !== undefined

      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(closing)

      assert.isFalse(closedEarly)
      assert.strictEqual(messageOf(yield* Fiber.join(call)), 'succeeded: saved')
    }).pipe(Effect.scoped)
  )

  it.effect('ends a call still in own code after 30 seconds and names the plugin and hook', () =>
    Effect.gen(function* () {
      const hooks = makeHooks()
      const scope = yield* openScope
      yield* hooks
        .interceptAs('slow')(SaveHook, () => Effect.never)
        .pipe(Scope.provide(scope))
      const { call, closing } = yield* closeDuringCall(hooks, scope)

      yield* TestClock.adjust(CLOSE_LIMIT)
      yield* Fiber.join(closing)

      assert.strictEqual(
        messageOf(yield* Fiber.join(call)),
        'The "slow" plugin closed while its interceptor of "notes.save" was running'
      )
    }).pipe(Effect.scoped)
  )
})
