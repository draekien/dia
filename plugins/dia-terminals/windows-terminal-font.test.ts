import { NodeServices } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Logger, Option, Path, Result } from 'effect'
import { detectWindowsTerminalFont, windowsTerminalFont } from './windows-terminal-font'

const WINDOWS_POWERSHELL = '{61c54bbd-c2c6-5271-96e7-009a87ff44bf}'

const settingsJson = (profiles: unknown) => JSON.stringify({ profiles })

const fontOf = (text: string) => {
  const decoded = windowsTerminalFont(text)
  assert.isTrue(Result.isSuccess(decoded))
  return Result.isSuccess(decoded) ? Option.getOrNull(decoded.success) : undefined
}

const captureLogs = () => {
  const levels: Array<string> = []
  const logger = Logger.make(({ logLevel }) => {
    levels.push(logLevel)
  })
  return { levels, layer: Logger.layer([logger], { mergeWithExisting: false }) }
}

describe('windowsTerminalFont', () => {
  it('reads the defaults font and converts 12 pt to 16 px', () => {
    const text = settingsJson({ defaults: { font: { face: 'Fisa Code', size: 12 } }, list: [] })

    assert.deepStrictEqual(fontOf(text), {
      source: 'Windows Terminal',
      family: 'Fisa Code',
      size: 16
    })
  })

  it('takes each field from the Windows PowerShell profile over the defaults', () => {
    const text = settingsJson({
      defaults: { font: { face: 'Fisa Code', size: 12 } },
      list: [{ guid: WINDOWS_POWERSHELL, font: { face: 'CaskaydiaCove Nerd Font' } }]
    })

    assert.deepStrictEqual(fontOf(text), {
      source: 'Windows Terminal',
      family: 'CaskaydiaCove Nerd Font',
      size: 16
    })
  })

  it('recognises the Windows PowerShell profile by its command line', () => {
    const text = settingsJson({
      list: [
        {
          guid: '{00000000-0000-0000-0000-000000000001}',
          commandline: '%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\PowerShell.exe',
          font: { size: 9 }
        }
      ]
    })

    assert.deepStrictEqual(fontOf(text), { source: 'Windows Terminal', family: null, size: 12 })
  })

  it("ignores another profile's font", () => {
    const text = settingsJson({
      defaults: {},
      list: [{ guid: '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}', font: { face: 'Cascadia Code' } }]
    })

    assert.isNull(fontOf(text))
  })

  it('drops a size outside 6 to 72 px and a blank face', () => {
    const text = settingsJson({ defaults: { font: { face: '  ', size: 60 } } })

    assert.isNull(fontOf(text))
  })

  it('rounds a converted size to one decimal', () => {
    const text = settingsJson({ defaults: { font: { size: 11 } } })

    assert.strictEqual(fontOf(text)?.size, 14.7)
  })

  it('fails on a file with a comment, which JSON does not allow', () => {
    assert.isTrue(Result.isFailure(windowsTerminalFont('// generated\n{ "profiles": {} }')))
  })
})

const inLocalAppData = <A, E>(
  body: (
    localAppData: string,
    write: (relative: ReadonlyArray<string>, text: string) => Effect.Effect<void, unknown>
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dir = yield* fs.makeTempDirectoryScoped({ directory: '.', prefix: 'dia-wt-font-' })
    const write = (relative: ReadonlyArray<string>, text: string) =>
      Effect.gen(function* () {
        const file = path.join(dir, ...relative)
        yield* fs.makeDirectory(path.dirname(file), { recursive: true })
        yield* fs.writeFileString(file, text)
      })
    return yield* body(dir, write)
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const STABLE = [
  'Packages',
  'Microsoft.WindowsTerminal_8wekyb3d8bbwe',
  'LocalState',
  'settings.json'
]
const PREVIEW = [
  'Packages',
  'Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe',
  'LocalState',
  'settings.json'
]
const UNPACKAGED = ['Microsoft', 'Windows Terminal', 'settings.json']

const withFace = (face: string) => settingsJson({ defaults: { font: { face } } })

describe('detectWindowsTerminalFont', () => {
  it.effect('finds nothing and logs no warning when no settings file exists', () => {
    const { levels, layer } = captureLogs()
    return inLocalAppData((dir) =>
      Effect.gen(function* () {
        const font = yield* detectWindowsTerminalFont(dir)

        assert.isTrue(Option.isNone(font))
        assert.notInclude(levels, 'Warn')
      })
    ).pipe(Effect.provide(layer))
  })

  it.effect('finds nothing when LOCALAPPDATA is not set', () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone(yield* detectWindowsTerminalFont(undefined)))
    }).pipe(Effect.provide(NodeServices.layer))
  )

  it.effect('reads the stable release before the preview and unpackaged ones', () =>
    inLocalAppData((dir, write) =>
      Effect.gen(function* () {
        yield* write(UNPACKAGED, withFace('Unpackaged'))
        yield* write(PREVIEW, withFace('Preview'))
        yield* write(STABLE, withFace('Stable'))

        const font = yield* detectWindowsTerminalFont(dir)

        assert.strictEqual(Option.getOrNull(font)?.family, 'Stable')
      })
    )
  )

  it.effect('reads the unpackaged settings when no packaged release has any', () =>
    inLocalAppData((dir, write) =>
      Effect.gen(function* () {
        yield* write(UNPACKAGED, withFace('Unpackaged'))

        const font = yield* detectWindowsTerminalFont(dir)

        assert.strictEqual(Option.getOrNull(font)?.family, 'Unpackaged')
      })
    )
  )

  it.effect('finds nothing and logs a warning when the settings file does not parse', () => {
    const { levels, layer } = captureLogs()
    return inLocalAppData((dir, write) =>
      Effect.gen(function* () {
        yield* write(STABLE, '{ "profiles": { "defaults": { "font": { "face": "Fisa Code", } } } }')

        const font = yield* detectWindowsTerminalFont(dir)

        assert.isTrue(Option.isNone(font))
        assert.include(levels, 'Warn')
      })
    ).pipe(Effect.provide(layer))
  })
})
