import { ServiceKey } from '@dia/plugin'
import { Effect, type Option, Predicate, Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** One card of the session rail as the renderer reports it: its title and its rows in order. */
export const RailCategoryReport = Schema.Struct({
  title: Schema.String,
  rows: Schema.Array(
    Schema.Struct({
      plugin: Schema.String,
      id: Schema.String,
      name: Schema.String,
      order: Schema.Number
    })
  )
})
/** One reported card; see {@link RailCategoryReport}. */
export type RailCategoryReport = typeof RailCategoryReport.Type

/**
 * Replaces the session rail categories the dia-chat host entry holds with `categories`. The
 * dia-chat renderer calls it whenever the rail's rows change.
 */
export const ReportRailCategories = Rpc.make('ReportRailCategories', {
  payload: { categories: Schema.Array(RailCategoryReport) }
})

/** The session rail's categories and rows as a window last reported them. */
export interface ReportedRailCategories {
  /** The last report, or `None` until a window has reported one. */
  readonly current: Effect.Effect<Option.Option<ReadonlyArray<RailCategoryReport>>>
}

const isReportedRailCategories = (value: unknown): value is ReportedRailCategories =>
  Predicate.hasProperty(value, 'current') && Effect.isEffect(value.current)

/** Provided by the dia-chat host entry. Read it with `ctx.whenProvided([RailCategoriesKey], …)`. */
export const RailCategoriesKey = ServiceKey.make('chatRailCategories', isReportedRailCategories)
