import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { Effect, Option, Ref } from 'effect'
import { RailCategoriesKey, type RailCategoryReport, ReportRailCategories } from './rail-categories'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const reported = yield* Ref.make(Option.none<ReadonlyArray<RailCategoryReport>>())
    yield* ctx.serve(ReportRailCategories, ({ categories }) =>
      Ref.set(reported, Option.some(categories)).pipe(
        Effect.tap(() =>
          Effect.logDebug('Session rail categories reported', { categories: categories.length })
        )
      )
    )
    yield* ctx.provide(RailCategoriesKey, { current: Ref.get(reported) })
    yield* Effect.logInfo('Session rail categories provided', { plugin: ctx.name })
  })

export default setup
