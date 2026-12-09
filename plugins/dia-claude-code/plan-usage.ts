import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  type ModelPlanWindow,
  NoPlanLimits,
  PLAN_USAGE_MIN_INTERVAL,
  PlanLimits,
  type PlanUsage,
  type PlanUsageSource,
  type PlanWindow
} from '@dia-plugin/dia-agent-adapters/plan-usage'
import {
  Clock,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Option,
  Predicate,
  Ref,
  Schema,
  type Scope,
  Stream,
  SubscriptionRef
} from 'effect'
import { type ClaudeInstall, NOT_INSTALLED_REASON } from './claude-install'
import { messageOf, withIdleQuery } from './idle-query'

/** Longest a plan usage read may take before it counts as failed. */
export const PLAN_USAGE_TIMEOUT = Duration.seconds(30)

const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET'

/** A plan usage read failed; `reason` says why, for the log. */
export class PlanUsageReadFailed extends Data.TaggedError('PlanUsageReadFailed')<{
  readonly reason: string
}> {}

/** Reads Claude Code's usage reply once: the raw reply of the usage call, decoded by {@link makeClaudePlanUsage}. */
export type PlanUsageRead = Effect.Effect<unknown, PlanUsageReadFailed>

/**
 * Calls the experimental usage method of `query`, asking it to skip the transcript scan, and
 * returns its reply undecoded. Fails when `query` has no such method, after
 * {@link PLAN_USAGE_TIMEOUT}, or when the call throws.
 */
export const usageOf = (query: object): PlanUsageRead => {
  const method: unknown = Reflect.get(query, USAGE_METHOD)
  if (!Predicate.isFunction(method)) {
    return Effect.fail(new PlanUsageReadFailed({ reason: 'Claude Code has no usage call' }))
  }
  return Effect.tryPromise({
    try: () => Promise.resolve(Reflect.apply(method, query, [{ skipBehaviors: true }])),
    catch: (cause) => new PlanUsageReadFailed({ reason: messageOf(cause) })
  }).pipe(
    Effect.timeout(PLAN_USAGE_TIMEOUT),
    Effect.catchTag('TimeoutError', () =>
      Effect.fail(
        new PlanUsageReadFailed({
          reason: `Claude Code did not report usage within ${Duration.format(PLAN_USAGE_TIMEOUT)}`
        })
      )
    )
  )
}

/**
 * The {@link PlanUsageRead} that asks the Claude Code install `install` resolves, started in
 * `cwd` as a query that starts no turn. Fails with {@link NOT_INSTALLED_REASON} when there is no
 * install.
 */
export const readPlanUsage = (install: ClaudeInstall, cwd: string): PlanUsageRead =>
  Effect.gen(function* () {
    const path = yield* install.resolve
    if (Option.isNone(path)) {
      return yield* new PlanUsageReadFailed({ reason: NOT_INSTALLED_REASON })
    }
    return yield* withIdleQuery(path.value, cwd, usageOf)
  })

const ReplyWindow = Schema.Struct({
  utilization: Schema.NullOr(Schema.Number),
  resets_at: Schema.NullOr(Schema.String)
})
type ReplyWindow = typeof ReplyWindow.Type

const ModelReplyWindow = Schema.Struct({ ...ReplyWindow.fields, display_name: Schema.String })

const UsageReply = Schema.Struct({
  rate_limits_available: Schema.Boolean,
  rate_limits: Schema.NullOr(
    Schema.Struct({
      five_hour: Schema.optional(Schema.NullOr(ReplyWindow)),
      seven_day: Schema.optional(Schema.NullOr(ReplyWindow)),
      seven_day_opus: Schema.optional(Schema.NullOr(ReplyWindow)),
      seven_day_sonnet: Schema.optional(Schema.NullOr(ReplyWindow)),
      model_scoped: Schema.optional(Schema.Array(ModelReplyWindow))
    })
  )
})

const decodeReply = Schema.decodeUnknownEffect(UsageReply)

const clampPercent = (value: number): Effect.Effect<number> =>
  value >= 0 && value <= 100
    ? Effect.succeed(value)
    : Effect.as(
        Effect.logWarning('Clamped a plan usage percentage outside 0 to 100', { value }),
        Math.min(100, Math.max(0, value))
      )

const resetTime = (iso: string | null): DateTime.Utc | null =>
  iso === null ? null : Option.getOrNull(Option.map(DateTime.make(iso), DateTime.toUtc))

const windowOf = (
  reply: ReplyWindow | null | undefined
): Effect.Effect<Option.Option<PlanWindow>> =>
  reply === null ||
  reply === undefined ||
  reply.utilization === null ||
  !Number.isFinite(reply.utilization)
    ? Effect.succeedNone
    : Effect.map(clampPercent(reply.utilization), (usedPercent) =>
        Option.some({ usedPercent, resetsAt: resetTime(reply.resets_at) })
      )

const modelWindowOf = (
  model: string,
  reply: ReplyWindow | null | undefined
): Effect.Effect<Option.Option<ModelPlanWindow>> =>
  model === ''
    ? Effect.succeedNone
    : Effect.map(
        windowOf(reply),
        Option.map((window) => ({ ...window, model }))
      )

const uniqueByModel = (windows: ReadonlyArray<ModelPlanWindow>): ReadonlyArray<ModelPlanWindow> => [
  ...new Map(windows.map((window) => [window.model, window])).values()
]

const hasWindow = (limits: Pick<PlanLimits, 'session' | 'weekly' | 'models'>): boolean =>
  limits.session !== null || limits.weekly !== null || limits.models.length > 0

const limitsFromReply = Effect.fnUntraced(function* (raw: unknown) {
  const reply = yield* decodeReply(raw).pipe(
    Effect.mapError(
      (issue) =>
        new PlanUsageReadFailed({
          reason: `Claude Code reported usage dia cannot read: ${issue.message}`
        })
    )
  )
  const limits = reply.rate_limits
  if (!reply.rate_limits_available || limits === null) return NoPlanLimits.make({})
  const modelReplies: ReadonlyArray<readonly [string, ReplyWindow | null | undefined]> =
    limits.model_scoped === undefined
      ? [
          ['Opus', limits.seven_day_opus],
          ['Sonnet', limits.seven_day_sonnet]
        ]
      : limits.model_scoped.map((row) => [row.display_name, row] as const)
  const models = yield* Effect.forEach(modelReplies, ([model, window]) =>
    modelWindowOf(model, window)
  )
  const windows = {
    session: Option.getOrNull(yield* windowOf(limits.five_hour)),
    weekly: Option.getOrNull(yield* windowOf(limits.seven_day)),
    models: uniqueByModel(models.flatMap(Option.toArray))
  }
  if (!hasWindow(windows)) return NoPlanLimits.make({})
  return PlanLimits.make({ ...windows, readAt: yield* DateTime.now, refreshing: false })
})

const EventWindow = Schema.Struct({
  utilization: Schema.Finite,
  resetsAt: Schema.optional(Schema.Finite)
})
type EventWindow = typeof EventWindow.Type

const unifiedWindowSchemas = {
  five_hour: Schema.Struct({ unifiedWindows: Schema.Struct({ five_hour: EventWindow }) }),
  seven_day: Schema.Struct({ unifiedWindows: Schema.Struct({ seven_day: EventWindow }) })
}

const TopLevelWindow = Schema.Struct({
  rateLimitType: Schema.Literals(['five_hour', 'seven_day']),
  utilization: Schema.Finite,
  resetsAt: Schema.optional(Schema.Finite)
})

type EventWindowKey = keyof typeof unifiedWindowSchemas

const eventWindowOf = (info: unknown, key: EventWindowKey): Option.Option<EventWindow> => {
  const unified = Schema.decodeUnknownOption(unifiedWindowSchemas[key])(info)
  if (Option.isSome(unified)) {
    const windows: Record<EventWindowKey, EventWindow | undefined> = {
      five_hour: undefined,
      seven_day: undefined,
      ...unified.value.unifiedWindows
    }
    return Option.fromNullishOr(windows[key])
  }
  return Schema.decodeUnknownOption(TopLevelWindow)(info).pipe(
    Option.filter((top) => top.rateLimitType === key)
  )
}

const eventPercent = (window: EventWindow): Effect.Effect<Option.Option<number>> =>
  window.utilization >= 0 && window.utilization <= 1
    ? Effect.succeed(Option.some(window.utilization * 100))
    : Effect.as(
        Effect.logWarning('Ignored a rate limit utilization outside 0 to 1', {
          utilization: window.utilization
        }),
        Option.none()
      )

const applyEventWindow = (
  current: PlanWindow | null,
  window: EventWindow,
  usedPercent: number
): PlanWindow => ({
  usedPercent,
  resetsAt:
    window.resetsAt === undefined
      ? (current?.resetsAt ?? null)
      : DateTime.makeUnsafe(window.resetsAt * 1000)
})

const fieldOf: Record<EventWindowKey, 'session' | 'weekly'> = {
  five_hour: 'session',
  seven_day: 'weekly'
}

const foldEvent = Effect.fnUntraced(function* (reading: PlanUsage, info: unknown) {
  const base =
    reading._tag === 'PlanLimits'
      ? { session: reading.session, weekly: reading.weekly, models: reading.models }
      : { session: null, weekly: null, models: [] }
  const next = { ...base }
  for (const key of ['five_hour', 'seven_day'] as const) {
    const window = eventWindowOf(info, key)
    if (Option.isNone(window)) continue
    const percent = yield* eventPercent(window.value)
    if (Option.isNone(percent)) continue
    const field = fieldOf[key]
    next[field] = applyEventWindow(base[field], window.value, percent.value)
  }
  if (!hasWindow(next) || Equal.equals(next, base)) return Option.none<PlanUsage>()
  return Option.some<PlanUsage>(
    PlanLimits.make({ ...next, readAt: yield* DateTime.now, refreshing: false })
  )
})

/** {@link PlanUsageSource} plus the hook a Claude Code session feeds; only sessions receive this type. */
export interface ClaudePlanUsage extends PlanUsageSource {
  /**
   * Applies one SDK message a session received. A `rate_limit_event` can change the session and
   * weekly windows; a `result` (a turn end) starts a read when none started in the last
   * {@link PLAN_USAGE_MIN_INTERVAL}. Returns without waiting for the read it starts.
   */
  readonly observe: (message: SDKMessage) => Effect.Effect<void>
}

type ReadRequest = Data.TaggedEnum<{
  Join: { readonly done: Deferred.Deferred<void> }
  Start: { readonly done: Deferred.Deferred<void> }
  Skip: Record<never, never>
}>

const ReadRequest = Data.taggedEnum<ReadRequest>()

interface Flight {
  readonly lastStart: Option.Option<number>
  readonly running: Option.Option<Deferred.Deferred<void>>
}

/**
 * Builds Claude Code's plan usage, shared by every session and subscriber: `read` gives the
 * account's limits, and each session's rate limit events update them between reads. Reads run in
 * the surrounding scope, never two at once, and closing the scope interrupts a running read.
 */
export const makeClaudePlanUsage = Effect.fn('ClaudePlanUsage.make')(function* (
  read: PlanUsageRead
): Effect.fn.Return<ClaudePlanUsage, never, Scope.Scope> {
  const scope = yield* Effect.scope
  const state = yield* SubscriptionRef.make<{
    readonly reading: PlanUsage
    readonly refreshing: boolean
  }>({ reading: NoPlanLimits.make({}), refreshing: false })
  const flight = yield* Ref.make<Flight>({ lastStart: Option.none(), running: Option.none() })
  const minInterval = Duration.toMillis(PLAN_USAGE_MIN_INTERVAL)

  const finishRead = (done: Deferred.Deferred<void>) =>
    SubscriptionRef.update(state, (current) => ({ ...current, refreshing: false })).pipe(
      Effect.andThen(Ref.update(flight, (current) => ({ ...current, running: Option.none() }))),
      Effect.andThen(Deferred.succeed(done, undefined))
    )

  const runRead = (done: Deferred.Deferred<void>) =>
    Effect.gen(function* () {
      yield* SubscriptionRef.update(state, (current) => ({ ...current, refreshing: true }))
      yield* Effect.logDebug('Reading Claude Code plan usage')
      const reading = yield* Effect.flatMap(read, limitsFromReply)
      yield* SubscriptionRef.update(state, (current) => ({ ...current, reading }))
      yield* Effect.logInfo('Read Claude Code plan usage', {
        reading: reading._tag,
        windows:
          reading._tag === 'PlanLimits'
            ? Number(reading.session !== null) +
              Number(reading.weekly !== null) +
              reading.models.length
            : 0
      })
    }).pipe(
      Effect.catchTag('PlanUsageReadFailed', ({ reason }) =>
        Effect.logWarning('Could not read Claude Code plan usage; keeping the last reading', {
          reason
        })
      ),
      Effect.onExit(() => finishRead(done))
    )

  const requestRead = Effect.fnUntraced(function* (force: boolean) {
    const now = yield* Clock.currentTimeMillis
    const fresh = yield* Deferred.make<void>()
    const request = yield* Ref.modify(flight, (current): readonly [ReadRequest, Flight] => {
      if (Option.isSome(current.running)) {
        return [ReadRequest.Join({ done: current.running.value }), current]
      }
      const due =
        force ||
        Option.match(current.lastStart, {
          onNone: () => true,
          onSome: (started) => now - started >= minInterval
        })
      return due
        ? [
            ReadRequest.Start({ done: fresh }),
            { lastStart: Option.some(now), running: Option.some(fresh) }
          ]
        : [ReadRequest.Skip(), current]
    })
    if (request._tag === 'Start') yield* Effect.forkIn(runRead(request.done), scope)
    return request
  })

  const withRefreshing = ({
    reading,
    refreshing
  }: {
    readonly reading: PlanUsage
    readonly refreshing: boolean
  }): PlanUsage => (reading._tag === 'PlanLimits' ? { ...reading, refreshing } : reading)

  const observeRateLimit = (info: unknown) =>
    Effect.gen(function* () {
      const changed = yield* SubscriptionRef.modifySomeEffect(state, (current) =>
        Effect.map(foldEvent(current.reading, info), (next) =>
          Option.match(next, {
            onNone: () => [false, Option.none()] as const,
            onSome: (reading) => [true, Option.some({ ...current, reading })] as const
          })
        )
      )
      if (changed) yield* Effect.logDebug('A rate limit event changed the Claude Code plan usage')
    })

  return {
    changes: () =>
      Stream.unwrap(
        Effect.as(
          requestRead(false),
          SubscriptionRef.changes(state).pipe(
            Stream.map(withRefreshing),
            Stream.changesWith((left, right) => Equal.equals(left, right))
          )
        )
      ),
    refresh: () =>
      Effect.flatMap(requestRead(true), (request) =>
        request._tag === 'Skip' ? Effect.void : Deferred.await(request.done)
      ),
    observe: (message) => {
      if (message.type === 'rate_limit_event') return observeRateLimit(message.rate_limit_info)
      if (message.type === 'result') return Effect.asVoid(requestRead(false))
      return Effect.void
    }
  }
})
