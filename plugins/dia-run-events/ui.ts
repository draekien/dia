import { ServiceKey } from '@dia/plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Predicate } from 'effect'
import type { Atom } from 'effect/reactivity'
import type { RunSummary } from './summaries'

/** What a renderer plugin reads about every tab's summary. */
export interface RunSummariesUi {
  /** Every summary by pane id; empty until the Host entry first answers. */
  readonly summaries: Atom.Atom<ReadonlyMap<PaneId, RunSummary>>
}

const isRunSummariesUi = (value: unknown): value is RunSummariesUi =>
  Predicate.hasProperty(value, 'summaries')

/**
 * The key `dia-run-events` provides {@link RunSummariesUi} under in the renderer. Read it with
 * `useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES)`.
 */
export const RunSummariesUiKey = ServiceKey.make<'runSummariesUi', RunSummariesUi>(
  'runSummariesUi',
  isRunSummariesUi
)

/** The summaries to read while no plugin provides {@link RunSummariesUiKey}. */
export const NO_SUMMARIES: ReadonlyMap<PaneId, RunSummary> = new Map()
