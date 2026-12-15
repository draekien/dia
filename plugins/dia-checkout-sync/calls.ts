import { ProjectId } from '@dia/plugin'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** The name `dia-checkout-sync` serves its calls and settings page under. */
export const CHECKOUT_SYNC_PLUGIN = 'dia-checkout-sync'

/** The id of the Settings › Checkout sync page; open it with `openSettings`. */
export const CHECKOUT_SYNC_PAGE = 'checkout-sync'

/** The schedule value that turns checkout syncing off. */
export const SyncOff = Schema.TaggedStruct('SyncOff', {})

/** The schedule value that syncs every project's checkout every `minutes` minutes. */
export const SyncEvery = Schema.TaggedStruct('SyncEvery', {
  minutes: Schema.Literals([5, 15, 30])
})
/** See {@link SyncEvery}. */
export type SyncEvery = typeof SyncEvery.Type

/** When dia syncs project checkouts: never, or every 5, 15 or 30 minutes. */
export const SyncSchedule = Schema.Union([SyncOff, SyncEvery])
/** See {@link SyncSchedule}. */
export type SyncSchedule = typeof SyncSchedule.Type

/** The settings `dia-checkout-sync` saves. */
export const CheckoutSyncSettings = Schema.Struct({ schedule: SyncSchedule })
/** See {@link CheckoutSyncSettings}. */
export type CheckoutSyncSettings = typeof CheckoutSyncSettings.Type

/** The settings before the user saves any: sync every 5 minutes. */
export const DEFAULT_CHECKOUT_SYNC_SETTINGS: CheckoutSyncSettings = CheckoutSyncSettings.make({
  schedule: SyncEvery.make({ minutes: 5 })
})

/** An integer greater than 0. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

/** Skip reason: `origin/HEAD` is not set, or names a branch `origin` no longer has. */
export const NoDefaultBranch = Schema.TaggedStruct('NoDefaultBranch', {})

/** Skip reason: the checkout has no branch checked out. */
export const HeadDetached = Schema.TaggedStruct('HeadDetached', {})

/** Skip reason: the checkout has `branch` checked out, not `defaultBranch`. */
export const OffDefaultBranch = Schema.TaggedStruct('OffDefaultBranch', {
  branch: Schema.String,
  defaultBranch: Schema.String
})

/** Skip reason: a tracked file has changes, staged or not. */
export const TrackedChanges = Schema.TaggedStruct('TrackedChanges', {})

/** Skip reason: a busy run works in the checkout. */
export const ThreadRunning = Schema.TaggedStruct('ThreadRunning', {})

/** Skip reason: the checkout has `ahead` commits that the default branch on `origin` does not. */
export const LocalCommits = Schema.TaggedStruct('LocalCommits', { ahead: PositiveInt })

/** Why a sync left a checkout where it was. */
export const SkipReason = Schema.Union([
  NoDefaultBranch,
  HeadDetached,
  OffDefaultBranch,
  TrackedChanges,
  ThreadRunning,
  LocalCommits
])
/** See {@link SkipReason}. */
export type SkipReason = typeof SkipReason.Type

/** Outcome: the checkout was already at `origin`'s default branch. */
export const UpToDate = Schema.TaggedStruct('UpToDate', {})

/** Outcome: the checkout moved forward by `commits` commits. */
export const FastForwarded = Schema.TaggedStruct('FastForwarded', { commits: PositiveInt })

/** Outcome: the sync left the checkout where it was, for `reason`. */
export const Skipped = Schema.TaggedStruct('Skipped', { reason: SkipReason })

/** Outcome: a git command failed; `message` is git's error with URL credentials redacted. */
export const Failed = Schema.TaggedStruct('Failed', { message: Schema.String })

/** Outcome: the checkout has no `origin` remote, so there is nothing to sync from. */
export const NoRemote = Schema.TaggedStruct('NoRemote', {})

/** What one sync did to one checkout. */
export const SyncOutcome = Schema.Union([UpToDate, FastForwarded, Skipped, Failed, NoRemote])
/** See {@link SyncOutcome}. */
export type SyncOutcome = typeof SyncOutcome.Type

/** One sync of one project as the host keeps it: when it ended, as epoch milliseconds, and its outcome. */
export const SyncRecord = Schema.Struct({ at: Schema.Finite, outcome: SyncOutcome })
/** See {@link SyncRecord}. */
export type SyncRecord = typeof SyncRecord.Type

/** A project's last sync as the status shows it; `name` is the project's current display name. */
export const ProjectSyncResult = Schema.Struct({
  projectId: ProjectId,
  name: Schema.String,
  at: Schema.Finite,
  outcome: SyncOutcome
})
/** See {@link ProjectSyncResult}. */
export type ProjectSyncResult = typeof ProjectSyncResult.Type

/** The schedule, and the last sync of each user project that has had one, in workspace order. */
export const CheckoutSyncStatus = Schema.Struct({
  schedule: SyncSchedule,
  projects: Schema.Array(ProjectSyncResult)
})
/** See {@link CheckoutSyncStatus}. */
export type CheckoutSyncStatus = typeof CheckoutSyncStatus.Type

/** Streams the checkout sync status now and after each change. */
export const FollowCheckoutSync = Rpc.make('FollowCheckoutSync', {
  payload: {},
  success: CheckoutSyncStatus,
  stream: true
})

/** Saves `settings`; syncing follows the new schedule at once. A failed write is logged and the old schedule stays. */
export const SaveCheckoutSyncSettings = Rpc.make('SaveCheckoutSyncSettings', {
  payload: { settings: CheckoutSyncSettings }
})
