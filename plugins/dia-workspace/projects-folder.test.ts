import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Option, type Scope } from 'effect'
import { SqlClient } from 'effect/sql'
import { openDatabase } from '../../src/host/services/database'
import { workspaceMigrations } from './migrations'
import { openProjectsFolder } from './projects-folder'

const withProfile = <A, E>(
  body: (profile: {
    readonly writeSettings: (text: string) => Effect.Effect<void>
    readonly readSettings: Effect.Effect<string>
    readonly start: ReturnType<typeof openProjectsFolder>
  }) => Effect.Effect<A, E, FileSystem.FileSystem | SqlClient.SqlClient | Scope.Scope>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* fs.makeTempDirectoryScoped()
    const sql = yield* openDatabase(`${dir}/data.db`, workspaceMigrations)
    const path = `${dir}/settings.json`
    return yield* body({
      writeSettings: (text) => Effect.orDie(fs.writeFileString(path, text)),
      readSettings: Effect.orDie(fs.readFileString(path)),
      start: openProjectsFolder(`${dir}/settings.json`)
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const stored = (folder: string) => JSON.stringify({ projectsFolder: folder, theme: 'dark' })

describe('the projects folder', () => {
  it.effect('is copied from settings.json, which is left as it was', () =>
    withProfile(({ writeSettings, readSettings, start }) =>
      Effect.gen(function* () {
        yield* writeSettings(stored('F:/Dev'))

        const folder = yield* start

        assert.deepStrictEqual(yield* folder.get, Option.some('F:/Dev'))
        assert.strictEqual(yield* readSettings, stored('F:/Dev'))
      })
    )
  )

  it.effect('is copied once, so a later value of settings.json is not read', () =>
    withProfile(({ writeSettings, start }) =>
      Effect.gen(function* () {
        yield* writeSettings(stored('F:/Dev'))
        yield* start
        yield* writeSettings(stored('F:/Other'))

        const folder = yield* start

        assert.deepStrictEqual(yield* folder.get, Option.some('F:/Dev'))
      })
    )
  )

  it.effect('is not set without a settings file, and is copied from one a later start finds', () =>
    withProfile(({ writeSettings, start }) =>
      Effect.gen(function* () {
        const first = yield* start
        const before = yield* first.get
        yield* writeSettings(stored('F:/Dev'))

        const second = yield* start

        assert.deepStrictEqual(before, Option.none())
        assert.deepStrictEqual(yield* second.get, Option.some('F:/Dev'))
      })
    )
  )

  for (const [name, text] of [
    ['is not JSON', '{not json'],
    ['holds a folder that is not text', JSON.stringify({ projectsFolder: 42 })],
    ['holds an empty folder', stored('')]
  ] as const) {
    it.effect(`is not set when settings.json ${name}`, () =>
      withProfile(({ writeSettings, start }) =>
        Effect.gen(function* () {
          yield* writeSettings(text)

          const folder = yield* start

          assert.deepStrictEqual(yield* folder.get, Option.none())
        })
      )
    )
  }

  it.effect('keeps a chosen folder across a restart', () =>
    withProfile(({ writeSettings, start }) =>
      Effect.gen(function* () {
        yield* writeSettings(stored('F:/Old'))
        const first = yield* start
        yield* first.set('F:/Dev')

        const second = yield* start

        assert.deepStrictEqual(yield* second.get, Option.some('F:/Dev'))
      })
    )
  )

  it.effect('stays cleared after a restart while settings.json still holds the old folder', () =>
    withProfile(({ writeSettings, start }) =>
      Effect.gen(function* () {
        yield* writeSettings(stored('F:/Dev'))
        const first = yield* start
        yield* first.clear

        const second = yield* start

        assert.deepStrictEqual(yield* second.get, Option.none())
      })
    )
  )
})
