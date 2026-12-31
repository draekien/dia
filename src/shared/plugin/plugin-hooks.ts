import { Cause, Context, Data, Deferred, type Duration, Effect, Exit, Order } from 'effect'
import type { PluginServices } from './api'

type Handler = <A, E>(input: unknown, next: Effect.Effect<A, E>) => Effect.Effect<A, E>

interface Call {
  readonly withdrawn: Deferred.Deferred<never>
  runningNext: number
  ended: boolean
}

interface Interceptor {
  readonly plugin: string
  readonly hook: string
  readonly order: number
  readonly handler: Handler
  readonly inOwnCode: Set<Call>
  readonly drained: Deferred.Deferred<void>
  closing: boolean
}

interface HookRun {
  readonly seenDefects: Set<unknown>
  operationRan: boolean
  broken: Exit.Exit<never> | undefined
}

class InterceptorWithdrawnError extends Data.TaggedError('InterceptorWithdrawnError')<{
  readonly message: string
}> {}

const defectsOf = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<unknown> =>
  Exit.isFailure(exit)
    ? exit.cause.reasons.filter(Cause.isDieReason).map((reason) => reason.defect)
    : []

const byOrderThenPlugin: Order.Order<Interceptor> = Order.combine(
  Order.mapInput(Order.Number, (each: Interceptor) => each.order),
  Order.mapInput(Order.String, (each: Interceptor) => each.plugin)
)

const leaveOwnCode = (interceptor: Interceptor, call: Call) => {
  interceptor.inOwnCode.delete(call)
  if (interceptor.closing && interceptor.inOwnCode.size === 0) {
    Deferred.doneUnsafe(interceptor.drained, Exit.void)
  }
}

const returnToOwnCode = (interceptor: Interceptor, call: Call) => {
  if (call.runningNext > 0 || call.ended || interceptor.closing) return
  interceptor.inOwnCode.add(call)
}

const reportOwnDefects = Effect.fnUntraced(function* (
  run: HookRun,
  interceptor: Interceptor,
  exit: Exit.Exit<unknown, unknown>
) {
  const own = defectsOf(exit).filter((defect) => !run.seenDefects.has(defect))
  if (own.length === 0) return
  for (const defect of own) run.seenDefects.add(defect)
  run.broken ??= Exit.die(own[0])
  yield* Effect.logError('A plugin interceptor died, so the call failed', {
    plugin: interceptor.plugin,
    hook: interceptor.hook,
    operationRan: run.operationRan,
    defect: own[0]
  })
})

const runInterceptor = <A, E>(
  run: HookRun,
  interceptor: Interceptor,
  input: unknown,
  rest: Effect.Effect<A, E>
): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    if (interceptor.closing) return rest
    const call: Call = { withdrawn: Deferred.makeUnsafe(), runningNext: 0, ended: false }
    interceptor.inOwnCode.add(call)
    const next = Effect.suspend(() => {
      call.runningNext += 1
      leaveOwnCode(interceptor, call)
      return Effect.onExit(rest, () =>
        Effect.sync(() => {
          call.runningNext -= 1
          returnToOwnCode(interceptor, call)
        })
      )
    })
    return Effect.raceFirst(
      Effect.suspend(() => interceptor.handler(input, next)),
      Deferred.await(call.withdrawn)
    ).pipe(
      Effect.onExit((exit) =>
        Effect.suspend(() => {
          call.ended = true
          leaveOwnCode(interceptor, call)
          return reportOwnDefects(run, interceptor, exit)
        })
      )
    )
  })

const observedOperation = <A, E>(
  run: HookRun,
  operation: Effect.Effect<A, E>
): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    run.operationRan = true
    return Effect.onExit(operation, (exit) =>
      Effect.sync(() => {
        for (const defect of defectsOf(exit)) run.seenDefects.add(defect)
      })
    )
  })

/**
 * The interceptors of every hook of one process, by hook name. `runHook` is the `runHook` of every
 * plugin's `PluginServices`; `interceptAs(plugin)` is the `intercept` of `plugin`'s.
 */
export interface PluginHooks {
  readonly runHook: PluginServices['runHook']
  readonly interceptAs: (plugin: string) => PluginServices['intercept']
}

/**
 * An empty {@link PluginHooks}. Closing a scope that called `intercept` waits at most
 * `closeTimeLimit` for each of its interceptors, while calls run that handler's own code.
 */
export const makePluginHooks = (closeTimeLimit: Duration.Duration): PluginHooks => {
  const interceptors = new Map<string, ReadonlyArray<Interceptor>>()

  const interceptorsOf = (hook: string) => interceptors.get(hook) ?? []

  const add = (interceptor: Interceptor) => {
    const present = interceptorsOf(interceptor.hook)
    interceptors.set(interceptor.hook, [...present, interceptor].sort(byOrderThenPlugin))
  }

  const remove = (interceptor: Interceptor) => {
    const present = interceptorsOf(interceptor.hook)
    interceptors.set(
      interceptor.hook,
      present.filter((each) => each !== interceptor)
    )
  }

  const close = Effect.fnUntraced(function* (interceptor: Interceptor) {
    const { plugin, hook, inOwnCode } = interceptor
    interceptor.closing = true
    remove(interceptor)
    yield* Effect.logDebug('Removed a plugin interceptor', { plugin, hook })
    if (inOwnCode.size === 0) return
    yield* Effect.logInfo('Waiting for calls that run a closing interceptor', {
      plugin,
      hook,
      calls: inOwnCode.size
    })
    yield* Deferred.await(interceptor.drained).pipe(
      Effect.timeoutOption(closeTimeLimit),
      Effect.interruptible,
      Effect.exit
    )
    for (const call of inOwnCode) {
      yield* Deferred.die(
        call.withdrawn,
        new InterceptorWithdrawnError({
          message: `The "${plugin}" plugin closed while its interceptor of "${hook}" was running`
        })
      )
    }
  })

  return {
    interceptAs: (plugin) => (key, handler, options) =>
      Effect.acquireRelease(
        Effect.suspend(() => {
          const interceptor: Interceptor = {
            plugin,
            hook: key.name,
            order: options?.order ?? 0,
            handler: handler as Handler,
            inOwnCode: new Set(),
            drained: Deferred.makeUnsafe(),
            closing: false
          }
          add(interceptor)
          return Effect.logDebug('Added a plugin interceptor', {
            plugin,
            hook: key.name,
            order: interceptor.order
          }).pipe(Effect.as(interceptor))
        }),
        close
      ).pipe(Effect.asVoid),
    runHook: <I, A, E, R>(
      key: { readonly name: string },
      input: I,
      operation: Effect.Effect<A, E, R>
    ) =>
      Effect.gen(function* () {
        const present = interceptorsOf(key.name)
        if (present.length === 0) return yield* operation
        yield* Effect.logDebug('Running a hook', {
          hook: key.name,
          interceptors: present.map((each) => each.plugin)
        })
        const context = yield* Effect.context<R>()
        const run: HookRun = { seenDefects: new Set(), operationRan: false, broken: undefined }
        const innermost = observedOperation(
          run,
          Effect.updateContext(operation, (current: Context.Context<never>) =>
            Context.merge(current, context)
          )
        )
        const chain = present.reduceRight<Effect.Effect<A, E>>(
          (rest, interceptor) => runInterceptor(run, interceptor, input, rest),
          innermost
        )
        const exit = yield* Effect.exit(chain)
        return yield* run.broken ?? exit
      })
  }
}
