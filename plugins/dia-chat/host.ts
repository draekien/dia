import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { type Git, GitKey } from '@dia-plugin/dia-git/git'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, Option, Ref } from 'effect'
import { ListProjectEntries } from './calls'
import { makeProjectEntries } from './project-entries'
import { RailCategoriesKey, type RailCategoryReport, ReportRailCategories } from './rail-categories'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const git = yield* Ref.make(Option.none<Git>())
    yield* ctx.whenProvided([GitKey], ({ git: provided }) =>
      Effect.acquireRelease(Ref.set(git, Option.some(provided)), () => Ref.set(git, Option.none()))
    )
    const projectEntries = yield* makeProjectEntries(Ref.get(git)).pipe(
      Effect.provide(NodeServices.layer)
    )
    yield* ctx.serve(ListProjectEntries, ({ cwd }) => projectEntries.list(cwd))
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
