// @effect-diagnostics processEnv:off -- the tests set and read the environment variables the loader manages
// @effect-diagnostics processEnvInEffect:off -- the tests set and read the environment variables the loader manages
import { assert, describe, it } from '@effect/vitest'
import { ESBUILD_BINARY_PATH_ENV } from '@shared/ipc/host-process'
import { Effect, Exit } from 'effect'
import { afterEach, beforeEach, vi } from 'vitest'

const DIA_BINARY =
  'C:\\dia\\resources\\app.asar.unpacked\\node_modules\\@esbuild\\win32-x64\\esbuild.exe'
const USER_BINARY = 'C:\\tools\\esbuild.exe'
const NOT_LOADED = 'esbuild was not loaded'

let savedEnv: Record<string, string | undefined> = {}
let pathSeenByEsbuild: string | undefined

const setEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

const runLoader = (esbuildFails = false) =>
  Effect.gen(function* () {
    vi.resetModules()
    vi.doMock('esbuild', () => {
      pathSeenByEsbuild = process.env.ESBUILD_BINARY_PATH ?? 'unset'
      if (esbuildFails) throw new Error('esbuild failed to load')
      return { version: '0.28.2' }
    })
    const { loadEsbuildBinary } = yield* Effect.promise(() => import('./esbuild-binary-path'))
    return yield* Effect.exit(loadEsbuildBinary)
  })

beforeEach(() => {
  savedEnv = {
    ESBUILD_BINARY_PATH: process.env.ESBUILD_BINARY_PATH,
    [ESBUILD_BINARY_PATH_ENV]: process.env[ESBUILD_BINARY_PATH_ENV]
  }
  pathSeenByEsbuild = NOT_LOADED
})

afterEach(() => {
  vi.doUnmock('esbuild')
  for (const [name, value] of Object.entries(savedEnv)) setEnv(name, value)
})

describe('loadEsbuildBinary', () => {
  it.effect('loads esbuild with the path main passed', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathSeenByEsbuild, DIA_BINARY)
    })
  )

  it.effect('removes both variables once esbuild has loaded', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.isFalse('ESBUILD_BINARY_PATH' in process.env)
      assert.isFalse(ESBUILD_BINARY_PATH_ENV in process.env)
    })
  )

  it.effect("leaves the user's own ESBUILD_BINARY_PATH alone when main passed no path", () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', USER_BINARY)
      setEnv(ESBUILD_BINARY_PATH_ENV, undefined)

      yield* runLoader()

      assert.strictEqual(pathSeenByEsbuild, NOT_LOADED)
      assert.strictEqual(process.env.ESBUILD_BINARY_PATH, USER_BINARY)
    })
  )

  it.effect("loads with dia's path and then restores the user's own ESBUILD_BINARY_PATH", () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', USER_BINARY)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathSeenByEsbuild, DIA_BINARY)
      assert.strictEqual(process.env.ESBUILD_BINARY_PATH, USER_BINARY)
      assert.isFalse(ESBUILD_BINARY_PATH_ENV in process.env)
    })
  )

  it.effect('dies and still removes both variables when esbuild fails to load', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      const exit = yield* runLoader(true)

      assert.isTrue(Exit.hasDies(exit))
      assert.isFalse('ESBUILD_BINARY_PATH' in process.env)
      assert.isFalse(ESBUILD_BINARY_PATH_ENV in process.env)
    })
  )
})
