import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { describe, expect, it } from 'vitest'
import {
  type CheckoutSyncStatus,
  Failed,
  FastForwarded,
  LocalCommits,
  NoRemote,
  OffDefaultBranch,
  type ProjectSyncResult,
  Skipped,
  SyncEvery,
  SyncOff,
  type SyncOutcome,
  TrackedChanges,
  UpToDate
} from './calls'
import { outcomeText, summarize } from './status-text'

const result = (n: number, outcome: SyncOutcome): ProjectSyncResult => ({
  projectId: ProjectId.make(`00000000-0000-4000-8000-00000000000${n}`),
  name: `project ${n}`,
  at: 0,
  outcome
})

const syncing = (...outcomes: ReadonlyArray<SyncOutcome>): CheckoutSyncStatus => ({
  schedule: SyncEvery.make({ minutes: 5 }),
  projects: outcomes.map((outcome, index) => result(index + 1, outcome))
})

const SKIPPED = Skipped.make({ reason: TrackedChanges.make({}) })
const FAILED = Failed.make({ message: 'git fetch --prune origin exited with code 128' })

const MIDDLE_DOT = String.fromCodePoint(0xb7)

const textOf = (outcome: SyncOutcome) =>
  outcomeText(outcome)
    .map((part) => part.text)
    .join('')

describe('summarize', () => {
  it('says the checkouts are synced when every counted project is up to date or pulled', () => {
    expect(summarize(syncing(UpToDate.make({}), FastForwarded.make({ commits: 3 })))).toEqual({
      label: 'Checkouts synced',
      failed: false
    })
  })

  it('counts synced and skipped projects, leaving out a count of zero', () => {
    expect(summarize(syncing(UpToDate.make({}), UpToDate.make({}), SKIPPED))).toEqual({
      label: 'Checkouts: 2 synced, 1 skipped',
      failed: false
    })
  })

  it('counts synced, skipped and failed projects in that order, and flags the failure', () => {
    expect(summarize(syncing(FAILED, SKIPPED, UpToDate.make({})))).toEqual({
      label: 'Checkouts: 1 synced, 1 skipped, 1 failed',
      failed: true
    })
  })

  it('does not count a project without an origin remote', () => {
    expect(summarize(syncing(UpToDate.make({}), NoRemote.make({})))?.label).toBe('Checkouts synced')
  })

  it('shows nothing when every project lacks an origin remote', () => {
    expect(summarize(syncing(NoRemote.make({})))).toBeUndefined()
  })

  it('shows nothing before any project has a result', () => {
    expect(summarize(syncing())).toBeUndefined()
  })

  it('shows nothing while syncing is off, whatever earlier syncs did', () => {
    expect(summarize({ ...syncing(FAILED), schedule: SyncOff.make({}) })).toBeUndefined()
  })
})

describe('outcomeText', () => {
  it('agrees the commit count with its noun', () => {
    expect(textOf(FastForwarded.make({ commits: 1 }))).toBe('pulled 1 commit')
    expect(textOf(FastForwarded.make({ commits: 4 }))).toBe('pulled 4 commits')
    expect(textOf(Skipped.make({ reason: LocalCommits.make({ ahead: 1 }) }))).toBe(
      'skipped, it has 1 commit not on origin'
    )
  })

  it('marks branch names and git output as literal text', () => {
    const parts = outcomeText(
      Skipped.make({
        reason: OffDefaultBranch.make({ branch: 'feature-x', defaultBranch: 'main' })
      })
    )

    expect(parts.filter((part) => part.literal).map((part) => part.text)).toEqual([
      'feature-x',
      'main'
    ])
    expect(outcomeText(FAILED).at(-1)).toEqual({ text: FAILED.message, literal: true })
  })

  it('never separates text with a middle dot', () => {
    const outcomes = [
      UpToDate.make({}),
      FastForwarded.make({ commits: 2 }),
      SKIPPED,
      FAILED,
      NoRemote.make({})
    ]

    expect(outcomes.map(textOf).filter((text) => text.includes(MIDDLE_DOT))).toEqual([])
  })
})
