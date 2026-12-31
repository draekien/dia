import { ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { NodeFileSystem, NodePath } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Layer, Path } from 'effect'
import { ManualOnly, type ProjectScripts, ScriptId, type ThreadScript } from './calls'
import { moveScript, removeScript } from './script-edits'
import { makeScriptSettings } from './settings'

const PROJECT = ProjectId.make('20000000-0000-4000-8000-000000000001')

const script = (name: string, n: number): ThreadScript => ({
  id: ScriptId.make(`10000000-0000-4000-8000-00000000000${n}`),
  name,
  command: `${name.toLowerCase()}-command`,
  worktreeOnly: false,
  trigger: ManualOnly.make({})
})

const [first, second, third] = [script('First', 1), script('Second', 2), script('Third', 3)]

const platform = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)

const storeWith = (scripts: ProjectScripts) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dataDir = yield* fs.makeTempDirectoryScoped()
    const settings = yield* makeScriptSettings(dataDir)
    yield* settings.save(PROJECT, scripts)
    const file = path.join(dataDir, 'settings.json')
    const stored = fs
      .readFileString(file)
      .pipe(
        Effect.map(
          (text) =>
            (JSON.parse(text).projects[PROJECT] ?? []) as ReadonlyArray<{ readonly name: string }>
        )
      )
    return {
      settings,
      file,
      fs,
      storedNames: Effect.map(stored, (list) => list.map((each) => each.name))
    }
  })

describe('ScriptSettingsStore.update', () => {
  it.effect('keeps both of two changes started together', () =>
    Effect.gen(function* () {
      const { settings, storedNames } = yield* storeWith([first, second, third])

      yield* Effect.all(
        [
          settings.update(PROJECT, (scripts) => moveScript(scripts, first.id, 1)),
          settings.update(PROJECT, (scripts) => removeScript(scripts, third.id))
        ],
        { concurrency: 'unbounded' }
      )

      const current = (yield* settings.scriptsOf(PROJECT)).map((each) => each.name)
      assert.deepStrictEqual(current, ['Second', 'First'])
      assert.deepStrictEqual(yield* storedNames, ['Second', 'First'])
    }).pipe(Effect.provide(platform))
  )

  it.effect('removes the project from the file when its last script is removed', () =>
    Effect.gen(function* () {
      const { settings, file, fs } = yield* storeWith([first])

      yield* settings.update(PROJECT, (scripts) => removeScript(scripts, first.id))

      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(file)), { projects: {} })
    }).pipe(Effect.provide(platform))
  )

  it.effect('writes nothing when the change names a script that is not saved', () =>
    Effect.gen(function* () {
      const { settings, file, fs } = yield* storeWith([first, second])
      yield* fs.writeFileString(file, 'left untouched')

      yield* settings.update(PROJECT, (scripts) => removeScript(scripts, third.id))

      assert.strictEqual(yield* fs.readFileString(file), 'left untouched')
    }).pipe(Effect.provide(platform))
  )

  it.effect('writes nothing when the change returns the list it was given', () =>
    Effect.gen(function* () {
      const { settings, file, fs } = yield* storeWith([first, second])
      yield* fs.writeFileString(file, 'left untouched')

      yield* settings.update(PROJECT, (scripts) => moveScript(scripts, first.id, -1))

      assert.strictEqual(yield* fs.readFileString(file), 'left untouched')
    }).pipe(Effect.provide(platform))
  )
})
