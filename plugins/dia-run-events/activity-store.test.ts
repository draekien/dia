import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { SqlClient } from 'effect/sql'
import { RunEventStoreTestLayer } from '../../src/host/services/event-hub-test-layer'
import { ActivityStore, ActivityStoreLive } from './activity-store'
import { type Activity, NoActivity, Todo } from './summaries'

const PANE_A = '11111111-1111-4111-8111-111111111111'
const PANE_B = '22222222-2222-4222-8222-222222222222'

const withStore = <A, E>(body: Effect.Effect<A, E, ActivityStore | SqlClient.SqlClient>) =>
  body.pipe(Effect.provide(ActivityStoreLive), Effect.provide(RunEventStoreTestLayer))

describe('ActivityStore', () => {
  it.effect('loads the activity lines it saved, the latest line of each pane', () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* ActivityStore
        yield* store.save(new Map([[PANE_A, Todo.make({ text: 'First' })]]), new Set())

        yield* store.save(
          new Map<string, Activity>([
            [PANE_A, Todo.make({ text: 'Fixing the bug' })],
            [PANE_B, NoActivity.make({})]
          ]),
          new Set()
        )

        assert.deepStrictEqual(
          [...(yield* store.load)],
          [
            [PANE_A, Todo.make({ text: 'Fixing the bug' })],
            [PANE_B, NoActivity.make({})]
          ]
        )
      })
    )
  )

  it.effect('deletes only the removed panes', () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* ActivityStore
        const line = Todo.make({ text: 'x' })
        yield* store.save(
          new Map([
            [PANE_A, line],
            [PANE_B, line]
          ]),
          new Set()
        )

        yield* store.save(new Map(), new Set([PANE_A]))

        assert.deepStrictEqual([...(yield* store.load).keys()], [PANE_B])
      })
    )
  )

  it.effect('leaves out a row it cannot read and keeps the others', () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* ActivityStore
        const sql = yield* SqlClient.SqlClient
        yield* store.save(new Map([[PANE_A, NoActivity.make({})]]), new Set())
        yield* sql`INSERT INTO activity_lines (pane_id, activity_json) VALUES (${PANE_B}, 'nope')`

        assert.deepStrictEqual([...(yield* store.load).keys()], [PANE_A])
      })
    )
  )
})
