// @effect-diagnostics processEnv:off -- the Host sets esbuild's variable for the duration of one import and removes it, which the Config service cannot do
// @effect-diagnostics processEnvInEffect:off -- the Host sets esbuild's variable for the duration of one import and removes it, which the Config service cannot do
import { ESBUILD_BINARY_PATH_ENV } from '@shared/ipc/host-process'
import { Effect } from 'effect'

const restoreEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

/**
 * Loads esbuild so that it uses the binary main passed in {@link ESBUILD_BINARY_PATH_ENV}, and
 * leaves `process.env` without that variable and with `ESBUILD_BINARY_PATH` as it was before.
 * Run it once, before anything else imports esbuild (tsx's `register()` does). Does nothing when
 * the variable is absent. Dies when esbuild cannot be loaded.
 */
export const loadEsbuildBinary: Effect.Effect<void> = Effect.gen(function* () {
  const binaryPath = process.env[ESBUILD_BINARY_PATH_ENV]
  if (binaryPath === undefined) return
  const previous = process.env.ESBUILD_BINARY_PATH
  process.env.ESBUILD_BINARY_PATH = binaryPath
  yield* Effect.promise(() => import('esbuild')).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        restoreEnv('ESBUILD_BINARY_PATH', previous)
        delete process.env[ESBUILD_BINARY_PATH_ENV]
      })
    )
  )
  yield* Effect.logInfo('Loaded esbuild with the unpacked binary', { binaryPath })
}).pipe(Effect.withSpan('Host.loadEsbuildBinary'))
