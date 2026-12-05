import { ProjectId } from '@dia/plugin'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, type Path, Stream } from 'effect'
import { DEFAULT_WORKSPACE_SETTINGS, NamedBase, type WorkspaceDefaults } from './calls'
import { makeWorkspaceSettings } from './workspace-settings'

const DIA = ProjectId.make('11111111-1111-4111-8111-111111111111')

const WORKTREE_FROM_DEVELOP: WorkspaceDefaults = {
  workspace: 'Worktree',
  base: NamedBase.make({ name: 'origin/develop' })
}

const inTempDir = <A, E>(
  body: (dir: string) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped({
      directory: '.',
      prefix: 'dia-worktrees-settings-'
    })
    return yield* body(dir)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const current = (follow: Stream.Stream<import('./calls').WorkspaceSettings>) =>
  Stream.runHead(follow).pipe(Effect.map((head) => (head._tag === 'Some' ? head.value : undefined)))

describe('makeWorkspaceSettings', () => {
  it.effect('reads the checkout default when no file is saved', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const settings = yield* makeWorkspaceSettings(dir)

        assert.deepStrictEqual(yield* current(settings.follow), DEFAULT_WORKSPACE_SETTINGS)
      })
    )
  )

  it.effect('reads the checkout default when the file does not decode', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.writeFileString(`${dir}/settings.json`, '{"defaults":{"workspace":"Elsewhere"}}')

        const settings = yield* makeWorkspaceSettings(dir)

        assert.deepStrictEqual(yield* current(settings.follow), DEFAULT_WORKSPACE_SETTINGS)
      })
    )
  )

  it.effect('reads saved defaults and overrides in a store reopened on the same directory', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const first = yield* makeWorkspaceSettings(dir)
        yield* first.setDefaults(WORKTREE_FROM_DEVELOP)
        yield* first.setProjectOverride(DIA, { workspace: 'Checkout', base: null })

        const reopened = yield* makeWorkspaceSettings(dir)

        assert.deepStrictEqual(yield* current(reopened.follow), {
          defaults: WORKTREE_FROM_DEVELOP,
          projects: { [DIA]: { workspace: 'Checkout', base: null } }
        })
      })
    )
  )

  it.effect('removes a project override whose fields are both null', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const settings = yield* makeWorkspaceSettings(dir)
        yield* settings.setProjectOverride(DIA, { workspace: 'Worktree', base: null })

        yield* settings.setProjectOverride(DIA, { workspace: null, base: null })

        assert.deepStrictEqual((yield* current(settings.follow))?.projects, {})
      })
    )
  )

  it.effect('keeps the settings unchanged when the file cannot be written', () =>
    inTempDir((dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const settings = yield* makeWorkspaceSettings(`${dir}/missing-directory`)

        yield* settings.setDefaults(WORKTREE_FROM_DEVELOP)

        assert.deepStrictEqual(yield* current(settings.follow), DEFAULT_WORKSPACE_SETTINGS)
        assert.isFalse(yield* fs.exists(`${dir}/missing-directory/settings.json`))
      })
    )
  )
})
