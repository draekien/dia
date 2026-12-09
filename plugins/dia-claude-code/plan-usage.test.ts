import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  NoPlanLimits,
  PLAN_USAGE_MIN_INTERVAL,
  type PlanUsage
} from '@dia-plugin/dia-agent-adapters/plan-usage'
import { assert, describe, it } from '@effect/vitest'
import { DateTime, Effect, Exit, Fiber, Option, Ref, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { makeClaudePlanUsage, type PlanUsageRead, PlanUsageReadFailed, usageOf } from './plan-usage'

const FIVE_HOUR_RESET = '2026-12-09T05:29:59.976885+00:00'
const SEVEN_DAY_RESET = '2026-12-09T16:59:59.976903+00:00'

const liveReply = {
  session: { total_cost_usd: 0 },
  subscription_type: 'team',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 41, utilization_precise: 40.5, resets_at: FIVE_HOUR_RESET },
    seven_day: { utilization: 72, utilization_precise: 71.3, resets_at: SEVEN_DAY_RESET },
    seven_day_opus: null,
    seven_day_sonnet: null,
    limits: [{ kind: 'session', percent: 41 }],
    model_scoped: [
      { display_name: 'Fable', utilization: 0, resets_at: '2026-12-09T17:00:00+00:00' }
    ]
  },
  behaviors: null
}

const sdkMessage = (fields: Record<string, unknown>): SDKMessage =>
  ({
    uuid: '00000000-0000-0000-0000-000000000000',
    session_id: 'test-session',
    ...fields
  }) as unknown as SDKMessage

const turnEnd = sdkMessage({ type: 'result', subtype: 'success', is_error: false })

const rateLimitEvent = (info: Record<string, unknown>) =>
  sdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', ...info } })

const countingRead = (reads: Ref.Ref<number>, reply: unknown): PlanUsageRead =>
  Ref.update(reads, (count) => count + 1).pipe(Effect.as(reply))

const latest = (changes: Stream.Stream<PlanUsage>) =>
  changes.pipe(Stream.runHead, Effect.map(Option.getOrThrow))

const limitsOf = (usage: PlanUsage) => {
  assert.strictEqual(usage._tag, 'PlanLimits')
  if (usage._tag !== 'PlanLimits') throw new Error('unreachable')
  return usage
}

const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 10 }))

describe('usageOf', () => {
  it.effect('fails when the query has no usage call', () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(usageOf({}))

      assert.deepStrictEqual(
        exit,
        Exit.fail(new PlanUsageReadFailed({ reason: 'Claude Code has no usage call' }))
      )
    })
  )

  it.effect('asks the usage call to skip the transcript scan and returns its reply', () =>
    Effect.gen(function* () {
      const received: Array<unknown> = []
      const query = {
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(options: unknown) {
          received.push(options)
          return Promise.resolve(liveReply)
        }
      }

      const reply = yield* usageOf(query)

      assert.deepStrictEqual([reply, received], [liveReply, [{ skipBehaviors: true }]])
    })
  )

  it.effect('fails with the message of a usage call that throws', () =>
    Effect.gen(function* () {
      const query = {
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: () =>
          Promise.reject(new Error('usage endpoint rate limited'))
      }

      const exit = yield* Effect.exit(usageOf(query))

      assert.deepStrictEqual(
        exit,
        Exit.fail(new PlanUsageReadFailed({ reason: 'usage endpoint rate limited' }))
      )
    })
  )
})

describe('makeClaudePlanUsage — reading the usage reply', () => {
  const readOnce = (reply: unknown) =>
    Effect.gen(function* () {
      const planUsage = yield* makeClaudePlanUsage(Effect.succeed(reply))
      yield* planUsage.refresh()
      return yield* latest(planUsage.changes())
    })

  it.effect('maps the 5-hour, weekly and per-model windows of the reply', () =>
    Effect.gen(function* () {
      const limits = limitsOf(yield* readOnce(liveReply))

      assert.deepStrictEqual(
        {
          session: limits.session,
          weekly: limits.weekly,
          models: limits.models
        },
        {
          session: { usedPercent: 41, resetsAt: DateTime.makeUnsafe(FIVE_HOUR_RESET) },
          weekly: { usedPercent: 72, resetsAt: DateTime.makeUnsafe(SEVEN_DAY_RESET) },
          models: [
            {
              model: 'Fable',
              usedPercent: 0,
              resetsAt: DateTime.makeUnsafe('2026-12-09T17:00:00+00:00')
            }
          ]
        }
      )
    }).pipe(Effect.scoped)
  )

  it.effect('reports no plan limits for a sign-in without them', () =>
    Effect.gen(function* () {
      const usage = yield* readOnce({ rate_limits_available: false, rate_limits: null })

      assert.deepStrictEqual(usage, NoPlanLimits.make({}))
    }).pipe(Effect.scoped)
  )

  it.effect('reports no plan limits when every window has no utilization', () =>
    Effect.gen(function* () {
      const usage = yield* readOnce({
        rate_limits_available: true,
        rate_limits: { five_hour: { utilization: null, resets_at: null }, model_scoped: [] }
      })

      assert.deepStrictEqual(usage, NoPlanLimits.make({}))
    }).pipe(Effect.scoped)
  )

  it.effect('labels the Opus and Sonnet windows when the reply has no per-model list', () =>
    Effect.gen(function* () {
      const limits = limitsOf(
        yield* readOnce({
          rate_limits_available: true,
          rate_limits: {
            seven_day_opus: { utilization: 30, resets_at: null },
            seven_day_sonnet: { utilization: 5, resets_at: null }
          }
        })
      )

      assert.deepStrictEqual(limits.models, [
        { model: 'Opus', usedPercent: 30, resetsAt: null },
        { model: 'Sonnet', usedPercent: 5, resetsAt: null }
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('ignores the Opus window when the per-model list is present but empty', () =>
    Effect.gen(function* () {
      const limits = limitsOf(
        yield* readOnce({
          rate_limits_available: true,
          rate_limits: {
            seven_day: { utilization: 72, resets_at: null },
            seven_day_opus: { utilization: 30, resets_at: null },
            model_scoped: []
          }
        })
      )

      assert.deepStrictEqual(limits.models, [])
    }).pipe(Effect.scoped)
  )

  it.effect('clamps a percentage above 100 and leaves out an unreadable reset time', () =>
    Effect.gen(function* () {
      const limits = limitsOf(
        yield* readOnce({
          rate_limits_available: true,
          rate_limits: { five_hour: { utilization: 100.4, resets_at: 'soon' } }
        })
      )

      assert.deepStrictEqual(limits.session, { usedPercent: 100, resetsAt: null })
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the last reading when a later read fails', () =>
    Effect.gen(function* () {
      const failing = yield* Ref.make(false)
      const read = Effect.flatMap(Ref.get(failing), (fail) =>
        fail
          ? Effect.fail(new PlanUsageReadFailed({ reason: 'usage endpoint rate limited' }))
          : Effect.succeed(liveReply)
      )
      const planUsage = yield* makeClaudePlanUsage(read)
      yield* planUsage.refresh()
      yield* Ref.set(failing, true)

      yield* planUsage.refresh()

      assert.strictEqual(limitsOf(yield* latest(planUsage.changes())).weekly?.usedPercent, 72)
    }).pipe(Effect.scoped)
  )
})

describe('makeClaudePlanUsage — rate limit events', () => {
  it.effect('updates the weekly window from an event without another read', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))
      yield* planUsage.refresh()

      yield* planUsage.observe(
        rateLimitEvent({
          unifiedWindows: { seven_day: { utilization: 0.8, resetsAt: 1796835600 } }
        })
      )

      const limits = limitsOf(yield* latest(planUsage.changes()))
      assert.deepStrictEqual(
        [limits.weekly, limits.session?.usedPercent, yield* Ref.get(reads)],
        [{ usedPercent: 80, resetsAt: DateTime.makeUnsafe(1796835600 * 1000) }, 41, 1]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('shows only the windows an event carries when nothing was read', () =>
    Effect.gen(function* () {
      const planUsage = yield* makeClaudePlanUsage(usageOf({}))
      yield* planUsage.refresh()

      yield* planUsage.observe(
        rateLimitEvent({
          unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: 1796794200 } }
        })
      )

      const limits = limitsOf(yield* latest(planUsage.changes()))
      assert.deepStrictEqual(
        [limits.session, limits.weekly, limits.models],
        [{ usedPercent: 42, resetsAt: DateTime.makeUnsafe(1796794200 * 1000) }, null, []]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('uses the top-level utilization of the event when it has no unified windows', () =>
    Effect.gen(function* () {
      const planUsage = yield* makeClaudePlanUsage(Effect.succeed(liveReply))
      yield* planUsage.refresh()

      yield* planUsage.observe(rateLimitEvent({ rateLimitType: 'five_hour', utilization: 0.9 }))

      const limits = limitsOf(yield* latest(planUsage.changes()))
      assert.deepStrictEqual(limits.session, {
        usedPercent: 90,
        resetsAt: DateTime.makeUnsafe(FIVE_HOUR_RESET)
      })
    }).pipe(Effect.scoped)
  )

  it.effect('ignores an event utilization above 1', () =>
    Effect.gen(function* () {
      const planUsage = yield* makeClaudePlanUsage(Effect.succeed(liveReply))
      yield* planUsage.refresh()

      yield* planUsage.observe(rateLimitEvent({ rateLimitType: 'five_hour', utilization: 55 }))

      assert.strictEqual(limitsOf(yield* latest(planUsage.changes())).session?.usedPercent, 41)
    }).pipe(Effect.scoped)
  )
})

describe('makeClaudePlanUsage — when reads start', () => {
  it.effect('starts one read for a turn end and none for another within the interval', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))

      yield* planUsage.observe(turnEnd)
      yield* settle
      yield* TestClock.adjust('59 seconds')
      yield* planUsage.observe(turnEnd)
      yield* settle

      assert.strictEqual(yield* Ref.get(reads), 1)
    }).pipe(Effect.scoped)
  )

  it.effect('starts another read for a turn end once the interval has passed', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))

      yield* planUsage.observe(turnEnd)
      yield* settle
      yield* TestClock.adjust(PLAN_USAGE_MIN_INTERVAL)
      yield* planUsage.observe(turnEnd)
      yield* settle

      assert.strictEqual(yield* Ref.get(reads), 2)
    }).pipe(Effect.scoped)
  )

  it.effect('starts a read for the first subscriber only', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))

      yield* latest(planUsage.changes())
      yield* settle
      yield* latest(planUsage.changes())
      yield* settle

      assert.strictEqual(yield* Ref.get(reads), 1)
    }).pipe(Effect.scoped)
  )

  it.effect('starts a read for a refresh within the interval', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))
      yield* planUsage.refresh()

      yield* planUsage.refresh()

      assert.strictEqual(yield* Ref.get(reads), 2)
    }).pipe(Effect.scoped)
  )

  it.effect('joins a refresh to the read already running', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const slowRead = countingRead(reads, liveReply).pipe(Effect.delay('1 second'))
      const planUsage = yield* makeClaudePlanUsage(slowRead)

      const both = yield* Effect.forkChild(
        Effect.all([planUsage.refresh(), planUsage.refresh()], { concurrency: 2 })
      )
      yield* settle
      yield* TestClock.adjust('1 second')
      yield* Fiber.join(both)

      assert.strictEqual(yield* Ref.get(reads), 1)
    }).pipe(Effect.scoped)
  )

  it.effect('ignores messages that are neither turn ends nor rate limit events', () =>
    Effect.gen(function* () {
      const reads = yield* Ref.make(0)
      const planUsage = yield* makeClaudePlanUsage(countingRead(reads, liveReply))

      yield* planUsage.observe(sdkMessage({ type: 'assistant', message: { content: [] } }))
      yield* settle

      assert.strictEqual(yield* Ref.get(reads), 0)
    }).pipe(Effect.scoped)
  )
})
