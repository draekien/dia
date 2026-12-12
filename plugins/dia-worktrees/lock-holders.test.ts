import * as NodeServices from '@effect/platform-node/NodeServices'
import { assert, describe, it } from '@effect/vitest'
import { Config, Effect, Fiber, FileSystem, Layer, Path, Result, Sink, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { TestClock } from 'effect/testing'
import { type LockHolder, LockHolderNotEnded, LockLookupFailed } from './calls'
import {
  BOOTSTRAP,
  LOOKUP_TIMEOUT,
  type LookupHost,
  makeLockHolderLookup,
  WINDOWS_ONLY
} from './lock-holders'

const HOST: LookupHost = {
  mainPid: 9020,
  powershell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
}

const DIRECTORY = 'C:\\Users\\José\\dia\\trees\\日本'

const NODE: LockHolder = {
  pid: 11188,
  name: 'node.exe',
  startedAt: 1_797_016_788_566,
  holds: ['CurrentFolder'],
  partOfDia: false
}

const DIA: LockHolder = {
  pid: 9020,
  name: 'dia.exe',
  startedAt: 1_797_016_700_000,
  holds: ['OpenFile'],
  partOfDia: true
}

interface Reply {
  readonly stdout: string
  readonly exitCode?: number
  readonly hang?: boolean
}

interface Spawned {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly input: Record<string, unknown>
}

const inputOf = (command: ChildProcess.Command) =>
  Effect.gen(function* () {
    const options = (command as ChildProcess.StandardCommand).options
    const stdin = options.stdin as Stream.Stream<Uint8Array>
    const text = yield* Stream.mkString(Stream.decodeText(stdin))
    const [firstLine = ''] = text.split('\n')
    return JSON.parse(Buffer.from(firstLine, 'base64').toString('utf8')) as Record<string, unknown>
  })

const scripted = (replies: Array<Reply>) => {
  const spawned: Array<Spawned> = []
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const standard = command as ChildProcess.StandardCommand
      spawned.push({
        command: standard.command,
        args: standard.args,
        input: yield* Effect.orDie(inputOf(command))
      })
      const reply = replies.shift() ?? { stdout: '' }
      const stdout = Stream.encodeText(Stream.make(reply.stdout))
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode:
          reply.hang === true
            ? Effect.never
            : Effect.succeed(ChildProcessSpawner.ExitCode(reply.exitCode ?? 0)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout,
        stderr: Stream.empty,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void)
      })
    })
  )
  const layer = Layer.merge(
    NodeServices.layer,
    Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)
  )
  return { spawned, layer }
}

const found = (...holders: Array<LockHolder>) => JSON.stringify({ holders, complete: true })

describe('makeLockHolderLookup', () => {
  it.effect('find sends the directory and dia identity as UTF-8 and returns the holders', () => {
    const { spawned, layer } = scripted([{ stdout: found(DIA, NODE) }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)

      const result = yield* lookup.find(DIRECTORY)

      assert.deepStrictEqual(
        { result, spawned },
        {
          result: { holders: [DIA, NODE], complete: true },
          spawned: [
            {
              command: HOST.powershell,
              args: [
                '-NoProfile',
                '-NonInteractive',
                '-EncodedCommand',
                Buffer.from(BOOTSTRAP, 'utf16le').toString('base64')
              ],
              input: {
                command: 'find',
                directory: DIRECTORY,
                mainPid: HOST.mainPid
              }
            }
          ]
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('find fails without spawning on a host that is not Windows', () => {
    const { spawned, layer } = scripted([])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup({ ...HOST, powershell: undefined })

      const result = yield* Effect.result(lookup.find(DIRECTORY))

      assert.deepStrictEqual(
        { result, spawned: spawned.length },
        { result: Result.fail(new LockLookupFailed({ reason: WINDOWS_ONLY })), spawned: 0 }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('find reports the error the script printed', () => {
    const { layer } = scripted([{ stdout: JSON.stringify({ error: 'Add-Type failed' }) }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)

      const result = yield* Effect.result(lookup.find(DIRECTORY))

      assert.deepStrictEqual(
        result,
        Result.fail(new LockLookupFailed({ reason: 'Add-Type failed' }))
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('find reports a non-zero exit of PowerShell', () => {
    const { layer } = scripted([{ stdout: found(NODE), exitCode: 1 }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)

      const result = yield* Effect.result(lookup.find(DIRECTORY))

      assert.deepStrictEqual(
        result,
        Result.fail(new LockLookupFailed({ reason: 'PowerShell exited with code 1' }))
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('find reports output that is not the expected JSON', () => {
    const { layer } = scripted([{ stdout: '#< CLIXML' }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)

      const result = yield* Effect.result(lookup.find(DIRECTORY))

      assert.deepStrictEqual(
        result,
        Result.fail(new LockLookupFailed({ reason: 'The lookup printed unexpected output' }))
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('find fails when the script runs past the lookup timeout', () => {
    const { layer } = scripted([{ stdout: '', hang: true }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)

      const fiber = yield* Effect.forkChild(Effect.result(lookup.find(DIRECTORY)))
      yield* TestClock.adjust(LOOKUP_TIMEOUT)
      const result = yield* Fiber.join(fiber)

      assert.deepStrictEqual(
        result,
        Result.fail(new LockLookupFailed({ reason: 'The lookup did not finish within 30s' }))
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('end sends the PID and start time of a holder the latest find reported', () => {
    const { spawned, layer } = scripted([
      { stdout: found(NODE) },
      { stdout: JSON.stringify({ ended: true }) }
    ])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)

      const result = yield* Effect.result(lookup.end(DIRECTORY, NODE.pid, NODE.startedAt))

      assert.deepStrictEqual(
        { result, input: spawned[1]?.input },
        {
          result: Result.succeed(undefined),
          input: { command: 'end', pid: NODE.pid, startedAt: NODE.startedAt }
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('end succeeds when the process had already exited', () => {
    const { layer } = scripted([
      { stdout: found(NODE) },
      { stdout: JSON.stringify({ ended: false }) }
    ])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)

      const result = yield* Effect.result(lookup.end(DIRECTORY, NODE.pid, NODE.startedAt))

      assert.deepStrictEqual(result, Result.succeed(undefined))
    }).pipe(Effect.provide(layer))
  })

  it.effect('end reports what Windows refused', () => {
    const { layer } = scripted([
      { stdout: found(NODE) },
      { stdout: JSON.stringify({ refused: 'Access is denied' }) }
    ])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)

      const result = yield* Effect.result(lookup.end(DIRECTORY, NODE.pid, NODE.startedAt))

      assert.deepStrictEqual(
        result,
        Result.fail(
          new LockHolderNotEnded({
            pid: NODE.pid,
            reason: 'WindowsRefused',
            detail: 'Access is denied'
          })
        )
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('end refuses a holder that is part of dia without running the script', () => {
    const { spawned, layer } = scripted([{ stdout: found(DIA) }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)

      const result = yield* Effect.result(lookup.end(DIRECTORY, DIA.pid, DIA.startedAt))

      assert.deepStrictEqual(
        { result, spawned: spawned.length },
        {
          result: Result.fail(new LockHolderNotEnded({ pid: DIA.pid, reason: 'NotEndable' })),
          spawned: 1
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('end refuses a PID whose start time differs from the one the find reported', () => {
    const { spawned, layer } = scripted([{ stdout: found(NODE) }])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)

      const result = yield* Effect.result(lookup.end(DIRECTORY, NODE.pid, NODE.startedAt + 1))

      assert.deepStrictEqual(
        { result, spawned: spawned.length },
        {
          result: Result.fail(new LockHolderNotEnded({ pid: NODE.pid, reason: 'NotEndable' })),
          spawned: 1
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('end refuses a holder whose list a later failed find discarded', () => {
    const { layer } = scripted([
      { stdout: found(NODE) },
      { stdout: JSON.stringify({ error: 'Add-Type failed' }) }
    ])
    return Effect.gen(function* () {
      const lookup = yield* makeLockHolderLookup(HOST)
      yield* lookup.find(DIRECTORY)
      yield* Effect.result(lookup.find(DIRECTORY))

      const result = yield* Effect.result(lookup.end(DIRECTORY, NODE.pid, NODE.startedAt))

      assert.deepStrictEqual(
        result,
        Result.fail(new LockHolderNotEnded({ pid: NODE.pid, reason: 'NotEndable' }))
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    'ships a script that is ASCII only, because PowerShell reads stdin in the OEM code page',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path

        const script = yield* fs.readFile(path.join(import.meta.dirname, 'lock-holders.ps1'))

        assert.isTrue(script.every((byte) => byte < 0x80))
      }).pipe(Effect.provide(NodeServices.layer))
  )
})

const startNode = (cwd: string, code: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        ['-e', `${code};console.log('ready');setInterval(()=>{},1000)`],
        { cwd }
      )
    )
    yield* Stream.runHead(handle.stdout)
    return handle
  })

const POWERSHELL = Config.String('SystemRoot').pipe(
  Config.withDefault('C:\\Windows'),
  Effect.orElseSucceed(() => 'C:\\Windows'),
  Effect.flatMap((systemRoot) =>
    Effect.map(Path.Path, (path) =>
      path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    )
  )
)

describe.skipIf(process.platform !== 'win32')('makeLockHolderLookup on Windows', () => {
  it.live(
    'finds a process by its current folder and one by an open file, and ends one',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const root = yield* fs.makeTempDirectoryScoped({ prefix: 'dia-lock-é日本-' })
        const held = path.join(root, 'nested', 'held.txt')
        yield* fs.makeDirectory(path.join(root, 'nested'))
        yield* fs.writeFileString(held, 'held')
        const inFolder = yield* startNode(root, '')
        const holdingFile = yield* startNode(
          path.dirname(root),
          `require('fs').openSync(${JSON.stringify(held)}, 'r')`
        )
        const powershell = yield* POWERSHELL
        const asDia = yield* makeLockHolderLookup({ mainPid: process.pid, powershell })
        const asOther = yield* makeLockHolderLookup({ mainPid: process.ppid, powershell })

        const seenByDia = (yield* asDia.find(root)).holders
        const seenByOther = (yield* asOther.find(root)).holders
        const holderIn = (holders: ReadonlyArray<LockHolder>, pid: number) =>
          holders.find((holder) => holder.pid === pid)
        const current = holderIn(seenByOther, inFolder.pid)
        yield* asOther.end(root, inFolder.pid, current?.startedAt ?? -1)
        yield* inFolder.exitCode

        assert.deepStrictEqual(
          {
            inFolder: current?.holds,
            holdingFile: holderIn(seenByOther, holdingFile.pid)?.holds,
            partOfDia: [
              holderIn(seenByDia, inFolder.pid)?.partOfDia,
              holderIn(seenByOther, inFolder.pid)?.partOfDia
            ],
            ended: yield* inFolder.isRunning
          },
          {
            inFolder: ['CurrentFolder'],
            holdingFile: ['OpenFile'],
            partOfDia: [true, false],
            ended: false
          }
        )
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000
  )
})
