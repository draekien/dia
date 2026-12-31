import type { HostPluginContext } from '@dia/plugin'
import { type Git, GitKey } from '@dia-plugin/dia-git/git'
import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, Exit, FileSystem, Option, Path, Scope } from 'effect'
import type { ProjectEntry } from './calls'
import setup from './host'
import type { RailCategoryReport, ReportedRailCategories } from './rail-categories'

const SESSION: RailCategoryReport = {
  title: 'Session',
  rows: [{ plugin: 'dia-chat', id: 'context', name: 'Context', order: 10 }]
}

type ReportHandler = (payload: {
  readonly categories: ReadonlyArray<RailCategoryReport>
}) => Effect.Effect<void>

type ListHandler = (payload: { readonly cwd: string }) => Effect.Effect<ReadonlyArray<ProjectEntry>>

type GitSetup = (provided: { readonly git: Git }) => Effect.Effect<void, never, Scope.Scope>

const startHost = Effect.fnUntraced(function* () {
  const served = new Map<string, unknown>()
  const captured: { provided?: ReportedRailCategories; whenGit?: GitSetup } = {}
  const ctx = {
    name: 'dia-chat',
    serve: (rpc: { readonly _tag: string }, handler: unknown) => {
      served.set(rpc._tag, handler)
      return Effect.void
    },
    provide: (_key: unknown, service: ReportedRailCategories) => {
      captured.provided = service
      return Effect.void
    },
    whenProvided: (keys: ReadonlyArray<{ readonly name: string }>, whenGit: GitSetup) => {
      if (keys.some((key) => key.name === GitKey.name)) captured.whenGit = whenGit
      return Effect.void
    }
  } as unknown as HostPluginContext
  yield* setup(ctx)
  const report = served.get('ReportRailCategories') as ReportHandler | undefined
  const list = served.get('ListProjectEntries') as ListHandler | undefined
  const { provided, whenGit } = captured
  if (report === undefined || list === undefined || !provided || !whenGit) {
    return yield* Effect.die('dia-chat host did not serve and provide its calls and services')
  }
  return { report, list, provided, whenGit }
})

const directoryWithFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-chat-entries-' })
  yield* fs.writeFileString(path.join(root, 'a.ts'), '')
  return root
})

const gitListing = (files: ReadonlyArray<string>) =>
  ({ listFiles: () => Effect.succeed(files) }) as unknown as Git

describe('dia-chat host entry', () => {
  it.effect('knows no rail categories before a window reports them', () =>
    Effect.gen(function* () {
      const { provided } = yield* startHost()

      assert.deepStrictEqual(yield* provided.current, Option.none())
    })
  )

  it.effect('returns the categories the window last reported', () =>
    Effect.gen(function* () {
      const { report, provided } = yield* startHost()

      yield* report({ categories: [] })
      yield* report({ categories: [SESSION] })

      assert.deepStrictEqual(yield* provided.current, Option.some([SESSION]))
    })
  )

  it.effect('lists the entries of the directory asked for through the provided git', () =>
    Effect.gen(function* () {
      const root = yield* directoryWithFiles
      const { list, whenGit } = yield* startHost()
      yield* whenGit({ git: gitListing(['tracked.ts']) })

      assert.deepStrictEqual(yield* list({ cwd: root }), [{ path: 'tracked.ts', kind: 'file' }])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.effect('walks the directory once git is withdrawn', () =>
    Effect.gen(function* () {
      const root = yield* directoryWithFiles
      const { list, whenGit } = yield* startHost()
      const provider = yield* Scope.make()
      yield* whenGit({ git: gitListing(['tracked.ts']) }).pipe(Scope.provide(provider))
      yield* Scope.close(provider, Exit.void)

      assert.deepStrictEqual(yield* list({ cwd: root }), [{ path: 'a.ts', kind: 'file' }])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
