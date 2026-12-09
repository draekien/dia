import { Duration, type Effect, Schema, type Stream } from 'effect'

/** A share of a plan limit used, from 0 to 100. */
export const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

/**
 * One plan limit window: `usedPercent` of it is used, and it resets at `resetsAt`, or `null` when
 * the agent did not say when.
 */
export const PlanWindow = Schema.Struct({
  usedPercent: Percent,
  resetsAt: Schema.NullOr(Schema.DateTimeUtcFromString)
})
/** One plan limit window; see {@link PlanWindow}. */
export type PlanWindow = typeof PlanWindow.Type

/** A weekly window that counts only model `model`, labelled as the agent labels it (`Fable`). */
export const ModelPlanWindow = Schema.Struct({ ...PlanWindow.fields, model: Schema.NonEmptyString })
/** A per-model weekly window; see {@link ModelPlanWindow}. */
export type ModelPlanWindow = typeof ModelPlanWindow.Type

/** The adapter has no plan limits to show: none read yet, the sign-in has none, or every read failed. */
export const NoPlanLimits = Schema.TaggedStruct('NoPlanLimits', {})
/** No plan limits to show; see {@link NoPlanLimits}. */
export type NoPlanLimits = typeof NoPlanLimits.Type

/**
 * The latest plan limits: the session window, the weekly window for all models, and each
 * per-model weekly window. At least one of them is present; a reading with none is
 * {@link NoPlanLimits}. `readAt` is when a read last succeeded or an event last changed a window;
 * `refreshing` is whether a read is running.
 */
export const PlanLimits = Schema.TaggedStruct('PlanLimits', {
  session: Schema.NullOr(PlanWindow),
  weekly: Schema.NullOr(PlanWindow),
  models: Schema.Array(ModelPlanWindow),
  readAt: Schema.DateTimeUtcFromString,
  refreshing: Schema.Boolean
})
/** The latest plan limits; see {@link PlanLimits}. */
export type PlanLimits = typeof PlanLimits.Type

/** An adapter's plan usage for the account it is signed in with; match on `_tag`. */
export const PlanUsage = Schema.Union([NoPlanLimits, PlanLimits])
/** An adapter's plan usage; see {@link PlanUsage}. */
export type PlanUsage = typeof PlanUsage.Type

/** The shortest time between two reads that a subscription or a turn end starts. */
export const PLAN_USAGE_MIN_INTERVAL = Duration.seconds(60)

/**
 * An adapter's plan usage reading, offered as `AgentBackend.planUsage`. One source serves every
 * session and subscriber of the adapter, because the limits belong to the signed-in account.
 */
export interface PlanUsageSource {
  /**
   * The reading now, then every change. Each subscription starts a read when none started in the
   * last {@link PLAN_USAGE_MIN_INTERVAL}.
   */
  readonly changes: () => Stream.Stream<PlanUsage>
  /** Starts a read now, or joins the one running; completes when it ends, whatever its outcome. */
  readonly refresh: () => Effect.Effect<void>
}
