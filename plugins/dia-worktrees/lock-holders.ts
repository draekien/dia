import { Data, Duration, Effect, FileSystem, Path, Ref, Schema, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { LockHolderNotEnded, LockHolders, LockLookupFailed } from './calls'

/** Longest one run of the lookup script may take before it counts as failed. */
export const LOOKUP_TIMEOUT = Duration.seconds(30)

/**
 * The fixed command passed to PowerShell through `-EncodedCommand`: it reads the input from the
 * first line of stdin and runs the rest of stdin as the script.
 */
export const BOOTSTRAP =
  '$p=[Console]::In.ReadLine(); $s=[Console]::In.ReadToEnd(); & ([scriptblock]::Create($s)) $p'

/** Message of {@link LockLookupFailed} on a host that is not Windows. */
export const WINDOWS_ONLY = 'Lock lookup is only available on Windows'

/** The dia process the lookup runs for, and the PowerShell that runs it. */
export interface LookupHost {
  /** PID of dia's main process; its direct children running the same executable count as dia's. */
  readonly mainPid: number
  /** Full path of the 64-bit `powershell.exe`, or undefined when the host is not Windows. */
  readonly powershell: string | undefined
}

/** Finds and ends the processes holding a folder. Built by {@link makeLockHolderLookup}. */
export interface LockHolderLookup {
  /**
   * The processes holding `directory`. Also records the result for {@link LockHolderLookup.end};
   * call it before `end`. Fails with {@link LockLookupFailed} when the lookup cannot run.
   */
  readonly find: (directory: string) => Effect.Effect<LockHolders, LockLookupFailed>
  /**
   * Ends `pid` if the latest `find(directory)` reported it with `startedAt` and not part of dia.
   * Succeeds without ending anything when that process has exited. Fails with
   * {@link LockHolderNotEnded}.
   */
  readonly end: (
    directory: string,
    pid: number,
    startedAt: number
  ) => Effect.Effect<void, LockHolderNotEnded>
}

class ScriptFailed extends Data.TaggedError('ScriptFailed')<{ readonly reason: string }> {}

const ScriptError = Schema.Struct({ error: Schema.String })

const FindOutput = Schema.fromJsonString(Schema.Union([LockHolders, ScriptError]))

const EndOutput = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ ended: Schema.Boolean }),
    Schema.Struct({ refused: Schema.String }),
    ScriptError
  ])
)

const ENCODED_BOOTSTRAP = Buffer.from(BOOTSTRAP, 'utf16le').toString('base64')

const stdinOf = (input: object, script: string) =>
  new TextEncoder().encode(
    `${Buffer.from(JSON.stringify(input), 'utf8').toString('base64')}\n${script}`
  )

/**
 * Builds the {@link LockHolderLookup} for `host`. It runs `lock-holders.ps1`, shipped beside this
 * module, once per call. Call it once in the plugin's setup.
 */
export const makeLockHolderLookup = Effect.fnUntraced(function* (host: LookupHost) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const fs = yield* FileSystem.FileSystem
  const scriptPath = (yield* Path.Path).join(import.meta.dirname, 'lock-holders.ps1')
  const latest = yield* Ref.make(new Map<string, LockHolders>())

  const runScript = <A>(
    powershell: string,
    input: object,
    decode: (stdout: string) => Effect.Effect<A, Schema.SchemaError>
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const script = yield* fs.readFileString(scriptPath)
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            powershell,
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED_BOOTSTRAP],
            { stdin: Stream.succeed(stdinOf(input, script)) }
          )
        )
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode
          ],
          { concurrency: 'unbounded' }
        )
        if (exitCode !== 0) {
          yield* Effect.logWarning('The lock lookup script failed', { exitCode, stderr })
          return yield* new ScriptFailed({ reason: `PowerShell exited with code ${exitCode}` })
        }
        return yield* decode(stdout)
      })
    ).pipe(
      Effect.timeoutOrElse({
        duration: LOOKUP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new ScriptFailed({
              reason: `The lookup did not finish within ${Duration.format(LOOKUP_TIMEOUT)}`
            })
          )
      }),
      Effect.catchTag('PlatformError', (error) =>
        Effect.fail(new ScriptFailed({ reason: error.message }))
      ),
      Effect.catchTag('SchemaError', (error) =>
        Effect.logWarning('The lock lookup script printed unexpected output', {
          cause: error
        }).pipe(
          Effect.andThen(
            Effect.fail(new ScriptFailed({ reason: 'The lookup printed unexpected output' }))
          )
        )
      )
    )

  const forget = (directory: string) =>
    Ref.update(latest, (results) => {
      const next = new Map(results)
      next.delete(directory)
      return next
    })

  const lookUp = Effect.fnUntraced(function* (directory: string) {
    if (host.powershell === undefined) return yield* new ScriptFailed({ reason: WINDOWS_ONLY })
    const output = yield* runScript(
      host.powershell,
      { command: 'find', directory, mainPid: host.mainPid },
      Schema.decodeUnknownEffect(FindOutput)
    )
    if ('error' in output) return yield* new ScriptFailed({ reason: output.error })
    return output
  })

  const find = Effect.fn('LockHolderLookup.find')(function* (directory: string) {
    const result = yield* lookUp(directory).pipe(
      Effect.tapError((error) =>
        Effect.logWarning('Could not look up the processes holding a folder', {
          directory,
          reason: error.reason
        }).pipe(Effect.andThen(forget(directory)))
      ),
      Effect.mapError((error) => new LockLookupFailed({ reason: error.reason }))
    )
    yield* Ref.update(latest, (results) => new Map(results).set(directory, result))
    yield* Effect.logInfo('Looked up the processes holding a folder', {
      directory,
      holders: result.holders.length,
      complete: result.complete
    })
    return result
  })

  const terminate = Effect.fnUntraced(function* (pid: number, startedAt: number) {
    if (host.powershell === undefined) return yield* new ScriptFailed({ reason: WINDOWS_ONLY })
    return yield* runScript(
      host.powershell,
      { command: 'end', pid, startedAt },
      Schema.decodeUnknownEffect(EndOutput)
    )
  })

  const end = Effect.fn('LockHolderLookup.end')(function* (
    directory: string,
    pid: number,
    startedAt: number
  ) {
    const listed = (yield* Ref.get(latest))
      .get(directory)
      ?.holders.find((holder) => holder.pid === pid && holder.startedAt === startedAt)
    if (listed === undefined || listed.partOfDia) {
      yield* Effect.logWarning('Refused to end a process the lookup did not offer', {
        directory,
        pid
      })
      return yield* new LockHolderNotEnded({ pid, reason: 'NotEndable' })
    }
    const output = yield* terminate(pid, startedAt).pipe(
      Effect.mapError(
        (error) => new LockHolderNotEnded({ pid, reason: 'LookupFailed', detail: error.reason })
      )
    )
    if ('refused' in output) {
      yield* Effect.logWarning('Windows refused to end a process', {
        pid,
        detail: output.refused
      })
      return yield* new LockHolderNotEnded({
        pid,
        reason: 'WindowsRefused',
        detail: output.refused
      })
    }
    if ('error' in output) {
      return yield* new LockHolderNotEnded({ pid, reason: 'LookupFailed', detail: output.error })
    }
    yield* Effect.logInfo(
      output.ended ? 'Ended a process holding a folder' : 'The process had already exited',
      { directory, pid, name: listed.name }
    )
  })

  const lookup: LockHolderLookup = { find, end }
  return lookup
})
