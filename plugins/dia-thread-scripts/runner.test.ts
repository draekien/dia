import { tmpdir } from 'node:os'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Config, Effect, Option } from 'effect'
import { makeScriptRunner, type ScriptPlace, SPAWN_FAILED_EXIT_CODE, scriptShell } from './runner'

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

  it.effect.runIf(isWindows)('passes non-ASCII PowerShell output unchanged', () =>
    Effect.gen(function* () {
      const { output } = yield* runScript("Write-Output 'café'")

      assert.strictEqual(output.trim(), 'café')
    })
  )

  it.effect.runIf(isWindows)('passes non-ASCII PowerShell stderr output unchanged', () =>
    Effect.gen(function* () {
      const { output } = yield* runScript("[Console]::Error.WriteLine('café')")

      assert.strictEqual(output.trim(), 'café')
    })
  )

  it.effect.runIf(isWindows)('passes non-ASCII output of a console program unchanged', () =>
    Effect.gen(function* () {
      const { output } = yield* runScript('cmd /c echo café')

      assert.strictEqual(output.trim(), 'café')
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

describe('script shell', () => {
  it('runs a Windows script through PowerShell with UTF-8 output, then exits with the last command result', () => {
    const invocation = scriptShell('win32', undefined, 'pnpm install')

    assert.strictEqual(invocation.file, 'powershell.exe')
    assert.deepStrictEqual(invocation.args, [
      '-NoLogo',
      '-NoProfile',
      '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8\npnpm install\nif ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }'
    ])
  })

  it('runs a script elsewhere through the SHELL program with -c', () => {
    const invocation = scriptShell('linux', '/bin/zsh', 'pnpm install')

    assert.strictEqual(invocation.file, '/bin/zsh')
    assert.deepStrictEqual(invocation.args, ['-c', 'pnpm install'])
  })

  it('runs a script through /bin/sh when SHELL is not set', () => {
    const invocation = scriptShell('darwin', undefined, 'pnpm install')

    assert.strictEqual(invocation.file, '/bin/sh')
    assert.deepStrictEqual(invocation.args, ['-c', 'pnpm install'])
  })
})
