// @effect-diagnostics processEnv:off -- the Host sets esbuild's variable while esbuild starts its worker thread and tsx registers its loader, then removes it, which the Config service cannot do
// @effect-diagnostics processEnvInEffect:off -- the Host sets esbuild's variable while esbuild starts its worker thread and tsx registers its loader, then removes it, which the Config service cannot do
import { ESBUILD_BINARY_PATH_ENV } from '@shared/ipc/host-process'
import { Effect } from 'effect'

const restoreEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

const registerTsx = Effect.gen(function* () {
  const { register } = yield* Effect.promise(() => import('tsx/esm/api'))
  register()
})

const startEsbuildWorkerThread = Effect.gen(function* () {
  const esbuild = yield* Effect.promise(() => import('esbuild'))
  esbuild.transformSync('')
})

/**
 * Registers tsx's TypeScript loader, so the Host can import `.ts` plugin entries. When main
 * passed {@link ESBUILD_BINARY_PATH_ENV}, esbuild uses that binary on this thread, on the worker
 * thread its synchronous API runs on, and on a tsx loader thread, and afterwards `process.env` holds neither that variable nor dia's
 * `ESBUILD_BINARY_PATH`; an `ESBUILD_BINARY_PATH` set before keeps its value. Run it once, before
 * importing any `.ts` module. Dies when esbuild or tsx cannot be loaded or registered.
 */
export const registerTypeScriptLoader: Effect.Effect<void> = Effect.gen(function* () {
  const binaryPath = process.env[ESBUILD_BINARY_PATH_ENV]
  if (binaryPath === undefined) return yield* registerTsx
  const previous = process.env.ESBUILD_BINARY_PATH
  process.env.ESBUILD_BINARY_PATH = binaryPath
  yield* Effect.andThen(startEsbuildWorkerThread, registerTsx).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        restoreEnv('ESBUILD_BINARY_PATH', previous)
        delete process.env[ESBUILD_BINARY_PATH_ENV]
      })
    )
  )
  yield* Effect.logInfo('Registered the TypeScript loader with the unpacked esbuild binary', {
    binaryPath
  })
}).pipe(Effect.withSpan('Host.registerTypeScriptLoader'))
