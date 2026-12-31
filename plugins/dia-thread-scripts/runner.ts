import type { RunDirectory, RunInfo } from '@dia-plugin/dia-runs/runs'
import { type ShellCommand, shellCommand } from '@dia-plugin/dia-terminals/shell'
import { Duration, Effect, Option, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

/** The exit code a script is given when its process could not start. */
export const SPAWN_FAILED_EXIT_CODE = -1

const FORCE_KILL_AFTER = Duration.seconds(5)

const OUTPUT_BATCH_SIZE = 256

const OUTPUT_BATCH_WINDOW = Duration.millis(200)

const WINDOWS_UTF8_OUTPUT = '[Console]::OutputEncoding = [Text.Encoding]::UTF8'

const WINDOWS_EXIT_CHECK =
  'if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }'

/**
 * The shell that runs `command` on `platform`: `powershell.exe` on Windows, writing the output of
 * PowerShell and the console programs it starts as UTF-8 and reporting the exit code of the last
 * native program, or 1 when the last cmdlet failed; `shell` (the `SHELL` environment variable) or
 * `/bin/sh` elsewhere.
 */
export const scriptShell = (
  platform: NodeJS.Platform,
  shell: string | undefined,
  command: string
): ShellCommand =>
  shellCommand(
    platform,
    shell,
    platform === 'win32' ? `${WINDOWS_UTF8_OUTPUT}\n${command}\n${WINDOWS_EXIT_CHECK}` : command
  )

/**
 * Where a script of run `runId` runs: `directory`, the run's working directory, which is
 * `worktreePath` when the run works in a worktree of `projectDirectory`.
 */
export interface ScriptPlace {
  readonly runId: string
  readonly projectDirectory: string
  readonly directory: string
  readonly worktreePath: Option.Option<string>
}

/** The {@link ScriptPlace} of a run's directory as a lifecycle hook receives it. */
export const placeOfDirectory = (directory: RunDirectory): ScriptPlace => ({
  runId: directory.runId,
  projectDirectory: directory.projectDirectory,
  directory: directory.directory,
  worktreePath: Option.map(directory.worktree, (worktree) => worktree.path)
})

/** The {@link ScriptPlace} of a run as `Runs.list` reports it. */
export const placeOfRun = (run: RunInfo): ScriptPlace => ({
  runId: run.runId,
  projectDirectory: run.sourceDirectory,
  directory: run.cwd,
  worktreePath: run.cwd === run.sourceDirectory ? Option.none() : Option.some(run.cwd)
})

/**
 * The variables a script at `place` sees on top of dia's environment: `DIA_PROJECT_ROOT`,
 * `DIA_THREAD_ID`, and `DIA_WORKTREE_PATH` when the run works in a worktree.
 */
export const scriptEnvironment = (place: ScriptPlace): Record<string, string> => ({
  DIA_PROJECT_ROOT: place.projectDirectory,
  DIA_THREAD_ID: place.runId,
  ...Option.match(place.worktreePath, {
    onNone: () => ({}),
    onSome: (path) => ({ DIA_WORKTREE_PATH: path })
  })
})

/** Runs one script command as a process. */
export interface ScriptRunner {
  /**
   * Runs `command` in `place.directory` with {@link scriptEnvironment}, passing each piece of
   * its combined stdout and stderr text to `onOutput`, and returns its exit code, or
   * {@link SPAWN_FAILED_EXIT_CODE} when it could not start. Interrupting it kills the process.
   */
  readonly run: (
    command: string,
    place: ScriptPlace,
    onOutput: (text: string) => Effect.Effect<void>
  ) => Effect.Effect<number>
}

/**
 * A {@link ScriptRunner} that starts scripts through the platform `ChildProcessSpawner` with the
 * shell {@link scriptShell} picks for `platform` and `shell`.
 */
export const makeScriptRunner = (platform: NodeJS.Platform, shell: string | undefined) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const run: ScriptRunner['run'] = (command, place, onOutput) =>
      Effect.scoped(
        Effect.gen(function* () {
          const invocation = scriptShell(platform, shell, command)
          const handle = yield* spawner.spawn(
            ChildProcess.make(invocation.file, [...invocation.args], {
              cwd: place.directory,
              env: scriptEnvironment(place),
              extendEnv: true,
              stdin: 'ignore',
              forceKillAfter: FORCE_KILL_AFTER
            })
          )
          yield* Stream.merge(
            handle.stdout.pipe(Stream.decodeText()),
            handle.stderr.pipe(Stream.decodeText())
          ).pipe(
            Stream.groupedWithin(OUTPUT_BATCH_SIZE, OUTPUT_BATCH_WINDOW),
            Stream.runForEach((texts) => onOutput(texts.join('')))
          )
          const exitCode = Number(yield* handle.exitCode)
          yield* Effect.logDebug('A thread script exited', { runId: place.runId, exitCode })
          return exitCode
        })
      ).pipe(
        Effect.catch((error) =>
          Effect.logWarning('A thread script could not run', {
            runId: place.runId,
            directory: place.directory,
            error: error.message
          }).pipe(Effect.andThen(onOutput(`${error.message}\n`)), Effect.as(SPAWN_FAILED_EXIT_CODE))
        )
      )

    return { run } satisfies ScriptRunner
  })
