import { tmpdir } from 'node:os'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Config, Effect, Option } from 'effect'
import { makeScriptRunner, type ScriptPlace, SPAWN_FAILED_EXIT_CODE } from './runner'

const isWindows = process.platform === 'win32'

const place: ScriptPlace = {
  runId: 'run-7',
  projectDirectory: tmpdir(),
  directory: tmpdir(),
  worktreePath: Option.some('/trees/shop-7')
}

const runScript = (command: string, at: ScriptPlace = place) =>
  Effect.gen(function* () {
    const shell = yield* Config.String('SHELL').pipe(
      Config.option,
      Effect.orElseSucceed(() => Option.none<string>())
    )
    const runner = yield* makeScriptRunner(process.platform, Option.getOrUndefined(shell))
    let output = ''
    const exitCode = yield* runner.run(command, at, (text) =>
      Effect.sync(() => {
        output += text
      })
    )
    return { exitCode, output }
  }).pipe(Effect.provide(NodeServices.layer))

describe('script runner', () => {
  it.effect('reports the exit code of the last command', () =>
    Effect.gen(function* () {
      const { exitCode } = yield* runScript('exit 3')

      assert.strictEqual(exitCode, 3)
    })
  )

  it.effect('reports 0 for a command that succeeds', () =>
    Effect.gen(function* () {
      const { exitCode } = yield* runScript('echo done')

      assert.strictEqual(exitCode, 0)
    })
  )

  it.effect('reports a failure when a trailing comment follows a failing native command', () =>
    Effect.gen(function* () {
      const command = isWindows ? 'cmd /c exit 5 # note' : 'sh -c "exit 5" # note'

      const { exitCode } = yield* runScript(command)

      assert.strictEqual(exitCode, 5)
    })
  )

  it.effect.runIf(isWindows)('reports 1 when the last PowerShell cmdlet fails', () =>
    Effect.gen(function* () {
      const { exitCode } = yield* runScript("Write-Error 'boom'")

      assert.strictEqual(exitCode, 1)
    })
  )

  it.effect('gives the script the thread variables', () =>
    Effect.gen(function* () {
      const command = isWindows
        ? 'Write-Output "$env:DIA_THREAD_ID|$env:DIA_PROJECT_ROOT|$env:DIA_WORKTREE_PATH"'
        : 'echo "$DIA_THREAD_ID|$DIA_PROJECT_ROOT|$DIA_WORKTREE_PATH"'

      const { output } = yield* runScript(command)

      assert.strictEqual(output.trim(), `run-7|${tmpdir()}|/trees/shop-7`)
    })
  )

  it.effect('passes stderr output to the callback', () =>
    Effect.gen(function* () {
      const command = isWindows ? '[Console]::Error.WriteLine("to stderr")' : 'echo "to stderr" >&2'

      const { output } = yield* runScript(command)

      assert.strictEqual(output.trim(), 'to stderr')
    })
  )

  it.effect('reports the spawn failure exit code when the folder does not exist', () =>
    Effect.gen(function* () {
      const missing = `${tmpdir()}/dia-thread-scripts-missing-folder`

      const { exitCode } = yield* runScript('echo never', { ...place, directory: missing })

      assert.strictEqual(exitCode, SPAWN_FAILED_EXIT_CODE)
    })
  )
})
