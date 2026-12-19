import type { HostPluginContext } from '@dia/plugin'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import setup from './host'
import type { RailCategoryReport, ReportedRailCategories } from './rail-categories'

const SESSION: RailCategoryReport = {
  title: 'Session',
  rows: [{ plugin: 'dia-chat', id: 'context', name: 'Context', order: 10 }]
}

type ReportHandler = (payload: {
  readonly categories: ReadonlyArray<RailCategoryReport>
}) => Effect.Effect<void>

const startHost = Effect.fnUntraced(function* () {
  const captured: { report?: ReportHandler; provided?: ReportedRailCategories } = {}
  const ctx = {
    name: 'dia-chat',
    serve: (_rpc: unknown, handler: ReportHandler) => {
      captured.report = handler
      return Effect.void
    },
    provide: (_key: unknown, service: ReportedRailCategories) => {
      captured.provided = service
      return Effect.void
    }
  } as unknown as HostPluginContext
  yield* setup(ctx)
  const { report, provided } = captured
  if (report === undefined || provided === undefined) {
    return yield* Effect.die('dia-chat host did not serve and provide the rail categories')
  }
  return { report, provided }
})

describe('dia-chat host entry', () => {
  it.effect('knows no rail categories before a window reports them', () =>
    Effect.gen(function* () {
      const { provided } = yield* startHost()

      assert.deepStrictEqual(yield* provided.current, Option.none())
    })
  )

  it.effect('returns the categories the window last reported', () =>
    Effect.gen(function* () {
      const { report, provided } = yield* startHost()

      yield* report({ categories: [] })
      yield* report({ categories: [SESSION] })

      assert.deepStrictEqual(yield* provided.current, Option.some([SESSION]))
    })
  )
})
