// @vitest-environment jsdom
// @effect-diagnostics asyncFunction:off -- the fake stands in for the Promise-based window.dia bridge.
import { actions, atomRegistry } from '@dia/renderer-plugin'
import type { PluginServices } from '@shared/plugin/api'
import { Effect, Option, Schema, type Scope } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RunSummariesSnapshot, RunSummariesUpdate, RunSummaryChanged } from './calls'
import setup from './renderer'
import { NoActivity, RunSummary, StatusIdle, StatusWorking } from './summaries'
import type { RunSummariesUi } from './ui'

const RUN = '11111111-1111-4111-8111-111111111111'
const OTHER_RUN = '22222222-2222-4222-8222-222222222222'
const encode = Schema.encodeSync(Schema.toCodecJson(RunSummariesUpdate))

const summary = (paneId: string, status: RunSummary['status']) =>
  RunSummary.make({ paneId, status, activity: NoActivity.make({}) })

const start = () => {
  let emit: (update: RunSummariesUpdate) => void = () => {}
  let subscribed = false
  Object.assign(window, {
    dia: {
      plugins: {
        subscribe: (
          _plugin: string,
          _tag: string,
          _payload: unknown,
          onValue: (value: unknown) => void
        ) => {
          emit = (update) => onValue(encode(update))
          subscribed = true
          return () => {}
        },
        onStatusChanged: () => () => {}
      }
    }
  })
  let provided: Option.Option<RunSummariesUi> = Option.none()
  const ctx = {
    name: 'dia-run-events',
    provide: (_key: unknown, value: RunSummariesUi) =>
      Effect.sync(() => {
        provided = Option.some(value)
      })
  } as unknown as PluginServices
  return {
    run: <A>(body: Effect.Effect<A, unknown, Scope.Scope>) =>
      Effect.runPromise(Effect.scoped(Effect.andThen(setup(ctx), body))),
    emit: (update: RunSummariesUpdate) => emit(update),
    subscribed: () => subscribed,
    summaries: () => atomRegistry.get(Option.getOrThrow(provided).summaries)
  }
}

const until = (check: () => void) => Effect.promise(() => vi.waitFor(check))

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'dia')
})

describe('dia-run-events renderer entry', () => {
  it('replaces the summaries on a snapshot and resumes the selected tab once for each', async () => {
    const resume = vi.spyOn(actions, 'resumeSelectedTab').mockImplementation(() => {})
    const plugin = start()

    await plugin.run(
      Effect.gen(function* () {
        yield* until(() => expect(plugin.subscribed()).toBe(true))
        plugin.emit(RunSummariesSnapshot.make({ summaries: [summary(RUN, StatusIdle.make({}))] }))
        yield* until(() => expect(resume).toHaveBeenCalledTimes(1))
        resume.mockClear()
        plugin.emit(RunSummaryChanged.make({ summary: summary(OTHER_RUN, StatusWorking.make({})) }))
        yield* until(() => expect([...plugin.summaries().keys()]).toEqual([RUN, OTHER_RUN]))
        expect(resume).not.toHaveBeenCalled()

        plugin.emit(
          RunSummariesSnapshot.make({ summaries: [summary(OTHER_RUN, StatusIdle.make({}))] })
        )

        yield* until(() => expect([...plugin.summaries().keys()]).toEqual([OTHER_RUN]))
        expect(resume).toHaveBeenCalledTimes(1)
      })
    )
  })
})
