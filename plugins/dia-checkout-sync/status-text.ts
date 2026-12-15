import { DateTime } from 'effect'
import type { CheckoutSyncStatus, ProjectSyncResult, SkipReason, SyncOutcome } from './calls'

/** A run of tooltip text; `literal` text is git's or the repository's own words and renders in mono. */
export interface TextPart {
  readonly text: string
  readonly literal: boolean
}

/** What the status bar entry shows: its label, and whether any sync failed. */
export interface StatusSummary {
  readonly label: string
  readonly failed: boolean
}

const plain = (text: string): TextPart => ({ text, literal: false })
const literal = (text: string): TextPart => ({ text, literal: true })

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

const isSynced = (outcome: SyncOutcome) =>
  outcome._tag === 'UpToDate' || outcome._tag === 'FastForwarded'

/**
 * The status bar entry's label and failure flag for `status`, or `undefined` when the entry shows
 * nothing: syncing is off, or no project has a result other than having no `origin` remote.
 */
export const summarize = (status: CheckoutSyncStatus): StatusSummary | undefined => {
  if (status.schedule._tag === 'SyncOff') return undefined
  const counted = status.projects.filter((project) => project.outcome._tag !== 'NoRemote')
  if (counted.length === 0) return undefined
  const synced = counted.filter((project) => isSynced(project.outcome)).length
  const skipped = counted.filter((project) => project.outcome._tag === 'Skipped').length
  const failed = counted.filter((project) => project.outcome._tag === 'Failed').length
  if (synced === counted.length) return { label: 'Checkouts synced', failed: false }
  const counts = [
    synced > 0 ? `${synced} synced` : undefined,
    skipped > 0 ? `${skipped} skipped` : undefined,
    failed > 0 ? `${failed} failed` : undefined
  ].filter((part) => part !== undefined)
  return { label: `Checkouts: ${counts.join(', ')}`, failed: failed > 0 }
}

const skipText = (reason: SkipReason): ReadonlyArray<TextPart> => {
  switch (reason._tag) {
    case 'TrackedChanges':
      return [plain('skipped, it has uncommitted changes')]
    case 'ThreadRunning':
      return [plain('skipped, a thread is running in it')]
    case 'LocalCommits':
      return [
        plain(`skipped, it has ${plural(reason.ahead, 'commit', 'commits')} not on `),
        literal('origin')
      ]
    case 'OffDefaultBranch':
      return [
        plain('skipped, it is on '),
        literal(reason.branch),
        plain(', not '),
        literal(reason.defaultBranch)
      ]
    case 'HeadDetached':
      return [plain('skipped, no branch is checked out')]
    case 'NoDefaultBranch':
      return [
        plain('skipped, '),
        literal('origin/HEAD'),
        plain(' is not set. Run '),
        literal('git remote set-head origin --auto')
      ]
  }
}

/** What one sync did to a project, as tooltip text without the project name or time. */
export const outcomeText = (outcome: SyncOutcome): ReadonlyArray<TextPart> => {
  switch (outcome._tag) {
    case 'FastForwarded':
      return [plain(`pulled ${plural(outcome.commits, 'commit', 'commits')}`)]
    case 'UpToDate':
      return [plain('up to date')]
    case 'Skipped':
      return skipText(outcome.reason)
    case 'Failed':
      return [plain('failed: '), literal(outcome.message)]
    case 'NoRemote':
      return [plain('no '), literal('origin'), plain(' remote')]
  }
}

/** `result`'s time as the user's locale writes hours and minutes, for example `14:05`. */
export const timeOf = (result: ProjectSyncResult): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(result.at), { timeStyle: 'short' })
