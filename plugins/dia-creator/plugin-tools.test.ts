import { type PluginControl, PluginNotFound } from '@dia/plugin'
import { toolError, toolText } from '@dia-plugin/dia-tools/tool'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Option } from 'effect'
import type { RailCategoryReport } from '../dia-chat/rail-categories'
import { makeCreatorTools, makeRailCategoriesTool } from './plugin-tools'

const SCOPE = { runId: 'run-1', labels: ['dia-creator'], context: undefined }

const plugins: PluginControl = {
  list: Effect.succeed([
    {
      name: 'clock',
      category: 'feature',
      origin: 'override',
      root: 'C:/trees/creator/plugins/clock',
      status: { _tag: 'Failed', message: 'SyntaxError in host.ts' },
      memoryBytes: 0,
      provides: []
    },
    {
      name: 'dia-chat',
      category: 'feature',
      origin: 'default',
      root: 'C:/app/plugins/dia-chat',
      status: { _tag: 'Loaded' },
      memoryBytes: 0,
      provides: []
    }
  ]),
  inspect: (name) => Effect.fail(new PluginNotFound({ plugin: name })),
  setOverride: () => Effect.die('not used'),
  clearOverride: () => Effect.die('not used'),
  reload: () => Effect.die('not used')
}

const tool = (name: string) => {
  const found = makeCreatorTools(plugins).find((entry) => entry.name === name)
  if (found === undefined) throw new Error(`No tool ${name}`)
  return found
}

describe('makeCreatorTools', () => {
  it.effect('lists each plugin with status, origin and folder, and the failure under it', () =>
    Effect.gen(function* () {
      const result = yield* tool('plugin_list').run({}, SCOPE)

      assert.deepStrictEqual(
        result,
        toolText(
          [
            'clock  Failed  override  C:/trees/creator/plugins/clock',
            '  SyntaxError in host.ts',
            'dia-chat  Loaded  default  C:/app/plugins/dia-chat'
          ].join('\n')
        )
      )
    })
  )

  it.effect('reports an unknown plugin name as an error', () =>
    Effect.gen(function* () {
      const result = yield* tool('plugin_inspect').run({ name: 'missing' }, SCOPE)

      assert.deepStrictEqual(result, toolError('No plugin named missing'))
    })
  )
})

const SESSION: RailCategoryReport = {
  title: 'Session',
  rows: [
    { plugin: 'dia-chat', id: 'context', name: 'Context', order: 10 },
    { plugin: 'dia-cost', id: 'tokens', name: 'Tokens', order: 20 }
  ]
}

const railCategoriesTool = (reported: Option.Option<ReadonlyArray<RailCategoryReport>>) =>
  makeRailCategoriesTool({ current: Effect.succeed(reported) })

describe('makeRailCategoriesTool', () => {
  it.effect('says no categories are known before a window has reported them', () =>
    Effect.gen(function* () {
      const result = yield* railCategoriesTool(Option.none()).run({}, SCOPE)

      assert.deepStrictEqual(
        result,
        toolText(
          'No dia window has shown a thread since dia started, so no session rail categories are known.'
        )
      )
    })
  )

  it.effect('returns an empty list when the window reported no categories', () =>
    Effect.gen(function* () {
      const result = yield* railCategoriesTool(Option.some([])).run({}, SCOPE)

      assert.deepStrictEqual(result, toolText('[]'))
    })
  )

  it.effect('returns each reported category with its rows as JSON', () =>
    Effect.gen(function* () {
      const result = yield* railCategoriesTool(Option.some([SESSION])).run({}, SCOPE)

      assert.deepStrictEqual(result, toolText(JSON.stringify([SESSION], null, 2)))
    })
  )
})
