// @effect-diagnostics processEnv:off -- the tests set and read the environment variables the loader manages
// @effect-diagnostics processEnvInEffect:off -- the tests set and read the environment variables the loader manages
import { assert, describe, it } from '@effect/vitest'
import { ESBUILD_BINARY_PATH_ENV } from '@shared/ipc/host-process'
import { Effect, Exit } from 'effect'
import { afterEach, beforeEach, vi } from 'vitest'

const DIA_BINARY =
  'C:\\dia\\resources\\app.asar.unpacked\\node_modules\\@esbuild\\win32-x64\\esbuild.exe'
const USER_BINARY = 'C:\\tools\\esbuild.exe'
const NOT_REACHED = 'not reached'

let savedEnv: Record<string, string | undefined> = {}
let pathAtImport: string | undefined
let pathAtRegister: string | undefined
let pathAtWorkerStart: string | undefined

const setEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

const runLoader = (registerFails = false) =>
  Effect.gen(function* () {
    vi.resetModules()
    vi.doMock('esbuild', () => ({
      transformSync: () => {
        pathAtWorkerStart = process.env.ESBUILD_BINARY_PATH
        return { code: '' }
      }
    }))
    vi.doMock('tsx/esm/api', () => {
      pathAtImport = process.env.ESBUILD_BINARY_PATH
      return {
        register: () => {
          pathAtRegister = process.env.ESBUILD_BINARY_PATH
          if (registerFails) throw new Error('tsx could not register its loader')
        }
      }
    })
    const { registerTypeScriptLoader } = yield* Effect.promise(() => import('./typescript-loader'))
    return yield* Effect.exit(registerTypeScriptLoader)
  })

beforeEach(() => {
  savedEnv = {
    ESBUILD_BINARY_PATH: process.env.ESBUILD_BINARY_PATH,
    [ESBUILD_BINARY_PATH_ENV]: process.env[ESBUILD_BINARY_PATH_ENV]
  }
  pathAtImport = NOT_REACHED
  pathAtRegister = NOT_REACHED
  pathAtWorkerStart = NOT_REACHED
})

afterEach(() => {
  vi.doUnmock('esbuild')
  vi.doUnmock('tsx/esm/api')
  for (const [name, value] of Object.entries(savedEnv)) setEnv(name, value)
})

describe('registerTypeScriptLoader', () => {
  it.effect('loads tsx and its esbuild with the path main passed', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathAtImport, DIA_BINARY)
    })
  )

  it.effect('keeps the path set while tsx starts its loader thread', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathAtRegister, DIA_BINARY)
    })
  )

  it.effect("starts esbuild's sync worker thread while the path is set", () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathAtWorkerStart, DIA_BINARY)
    })
  )

  it.effect('removes both variables once the loader is registered', () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', undefined)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.isFalse('ESBUILD_BINARY_PATH' in process.env)
      assert.isFalse(ESBUILD_BINARY_PATH_ENV in process.env)
    })
  )

  it.effect(
    "registers the loader and leaves the user's own ESBUILD_BINARY_PATH alone when main passed no path",
    () =>
      Effect.gen(function* () {
        setEnv('ESBUILD_BINARY_PATH', USER_BINARY)
        setEnv(ESBUILD_BINARY_PATH_ENV, undefined)

        yield* runLoader()

        assert.strictEqual(pathAtRegister, USER_BINARY)
        assert.strictEqual(process.env.ESBUILD_BINARY_PATH, USER_BINARY)
      })
  )

  it.effect("registers with dia's path and then restores the user's own ESBUILD_BINARY_PATH", () =>
    Effect.gen(function* () {
      setEnv('ESBUILD_BINARY_PATH', USER_BINARY)
      setEnv(ESBUILD_BINARY_PATH_ENV, DIA_BINARY)

      yield* runLoader()

      assert.strictEqual(pathAtRegister, DIA_BINARY)
      assert.strictEqual(process.env.ESBUILD_BINARY_PATH, USER_BINARY)
      assert.isFalse(ESBUILD_BINARY_PATH_ENV in process.env)
    })
  )

  it.effect('dies and still removes both variables when tsx cannot register', () =>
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
