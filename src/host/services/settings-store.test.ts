import { assert, describe, it } from '@effect/vitest'
import { Effect, FileSystem, Layer, Logger, Option, PlatformError } from 'effect'
import { makeSettingsStoreLive, SettingsStore } from './settings-store'

function makeTestSetup(
  initialContent: string | undefined,
  options: { readonly failRename?: boolean } = {}
): {
  readonly writes: Array<string>
  readonly stored: () => string | undefined
  readonly capturedLogs: ReadonlyArray<unknown>
  readonly testLayer: Layer.Layer<SettingsStore>
  readonly loggerLayer: Layer.Layer<never>
} {
  let stored = initialContent
  let pending: string | undefined
  const writes: string[] = []

  const fakeFs = FileSystem.makeNoop({
    exists: () => Effect.succeed(stored !== undefined),
    readFileString: () => Effect.sync(() => stored ?? '{}').pipe(Effect.tap(() => Effect.yieldNow)),
    writeFileString: (_path, data) => Effect.sync(() => (pending = data)),
    rename: (_from, to) =>
      options.failRename
        ? Effect.fail(
            PlatformError.systemError({
              _tag: 'PermissionDenied',
              module: 'FileSystem',
              method: 'rename',
              pathOrDescriptor: to
            })
          )
        : Effect.sync(() => {
            if (pending === undefined) return
            stored = pending
            writes.push(pending)
            pending = undefined
          })
  })

  const capturedLogs: unknown[] = []
  const captureLogger = Logger.make(({ message }) => {
    capturedLogs.push(...(Array.isArray(message) ? message : [message]))
  })

  const fsLayer = Layer.succeed(FileSystem.FileSystem)(fakeFs)
  const testLayer = Layer.provide(makeSettingsStoreLive('/userData'), fsLayer)
  const loggerLayer = Logger.layer([captureLogger], { mergeWithExisting: true })

  return { writes, stored: () => stored, capturedLogs, testLayer, loggerLayer }
}

describe('SettingsStore', () => {
  it.effect('keeps the previous settings file when the write cannot be moved into place', () =>
    Effect.gen(function* () {
      const previous = JSON.stringify({ theme: 'light' })
      const { stored, capturedLogs, testLayer, loggerLayer } = makeTestSetup(previous, {
        failRename: true
      })

      yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* store.setTheme('dark')
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.strictEqual(stored(), previous)
      assert.isTrue(capturedLogs.some((log) => String(log).includes('Failed to persist settings')))
    })
  )

  it.effect('concurrent setters each keep their change', () =>
    Effect.gen(function* () {
      const { stored, testLayer, loggerLayer } = makeTestSetup('{}')

      yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* Effect.all([store.setTheme('dark'), store.setTranscriptWidth('wide')], {
          concurrency: 'unbounded'
        })
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(JSON.parse(stored() ?? '{}'), {
        theme: 'dark',
        transcriptWidth: 'wide'
      })
    })
  )

  it.effect('getTheme returns None and warns when the file is not valid JSON', () =>
    Effect.gen(function* () {
      const { capturedLogs, testLayer, loggerLayer } = makeTestSetup('not json')

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        return yield* store.getTheme()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.isTrue(Option.isNone(result))
      assert.isTrue(
        capturedLogs.some((log) => String(log).includes('Ignoring unparseable settings file'))
      )
    })
  )

  it.effect('getTheme returns None when no settings file exists', () =>
    Effect.gen(function* () {
      const { testLayer, loggerLayer } = makeTestSetup(undefined)

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        return yield* store.getTheme()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.isTrue(Option.isNone(result))
    })
  )

  it.effect('getTheme returns the stored theme when the file is valid', () =>
    Effect.gen(function* () {
      const { testLayer, loggerLayer } = makeTestSetup(JSON.stringify({ theme: 'light' }))

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        return yield* store.getTheme()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(result, Option.some('light'))
    })
  )

  it.effect('getTheme returns None and warns when the theme is not a known value', () =>
    Effect.gen(function* () {
      const { capturedLogs, testLayer, loggerLayer } = makeTestSetup(
        JSON.stringify({ theme: 'sepia' })
      )

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        return yield* store.getTheme()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.isTrue(Option.isNone(result))
      assert.isTrue(
        capturedLogs.some((log) => String(log).includes('Ignoring malformed settings file'))
      )
    })
  )

  it.effect('setTheme persists the choice, then getTheme reflects it', () =>
    Effect.gen(function* () {
      const { writes, testLayer, loggerLayer } = makeTestSetup(undefined)

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* store.setTheme('dark')
        return yield* store.getTheme()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(result, Option.some('dark'))
      assert.deepStrictEqual(JSON.parse(writes[0]), { theme: 'dark' })
    })
  )

  it.effect('setTheme preserves an already-stored transcript width', () =>
    Effect.gen(function* () {
      const { writes, testLayer, loggerLayer } = makeTestSetup(
        JSON.stringify({ transcriptWidth: 'wide' })
      )

      yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* store.setTheme('system')
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(JSON.parse(writes[0]), { transcriptWidth: 'wide', theme: 'system' })
    })
  )

  it.effect('setPluginOverride keeps every key the store does not own unchanged', () =>
    Effect.gen(function* () {
      const untouched = {
        usageLimitResume: 'manual',
        adapters: {
          'dia-claude-code': { models: { opus: 'favourite' }, defaults: {}, extra: 1 }
        },
        fromANewerVersion: { nested: [1, null, 'two'] }
      }
      const { stored, testLayer, loggerLayer } = makeTestSetup(JSON.stringify(untouched))

      yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* store.setPluginOverride('notes', '/src/notes')
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(JSON.parse(stored() ?? '{}'), {
        ...untouched,
        pluginOverrides: { notes: '/src/notes' }
      })
    })
  )

  it.effect('getTranscriptWidth returns None when no width was stored', () =>
    Effect.gen(function* () {
      const { testLayer, loggerLayer } = makeTestSetup(JSON.stringify({ theme: 'dark' }))

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        return yield* store.getTranscriptWidth()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.isTrue(Option.isNone(result))
    })
  )

  it.effect('setTranscriptWidth persists the width beside other settings', () =>
    Effect.gen(function* () {
      const { writes, testLayer, loggerLayer } = makeTestSetup(JSON.stringify({ theme: 'dark' }))

      const result = yield* Effect.gen(function* () {
        const store = yield* SettingsStore
        yield* store.setTranscriptWidth('narrow')
        return yield* store.getTranscriptWidth()
      }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))

      assert.deepStrictEqual(result, Option.some('narrow'))
      assert.deepStrictEqual(JSON.parse(writes[0]), { theme: 'dark', transcriptWidth: 'narrow' })
    })
  )
})

describe('SettingsStore plugin overrides', () => {
  const run = <A>(
    initial: string | undefined,
    use: (store: SettingsStore['Service']) => Effect.Effect<A>
  ) => {
    const { testLayer, loggerLayer } = makeTestSetup(initial)
    return Effect.gen(function* () {
      return yield* use(yield* SettingsStore)
    }).pipe(Effect.provide(testLayer), Effect.provide(loggerLayer))
  }

  it.effect('returns no overrides when none were stored', () =>
    Effect.gen(function* () {
      const overrides = yield* run(undefined, (store) => store.getPluginOverrides())

      assert.deepStrictEqual(overrides, {})
    })
  )

  it.effect('replaces the stored path when an override is set again for the same plugin', () =>
    Effect.gen(function* () {
      const overrides = yield* run(
        JSON.stringify({ pluginOverrides: { notes: '/old' } }),
        (store) =>
          Effect.gen(function* () {
            yield* store.setPluginOverride('notes', '/new')
            yield* store.setPluginOverride('theme', '/other')
            return yield* store.getPluginOverrides()
          })
      )

      assert.deepStrictEqual(overrides, { notes: '/new', theme: '/other' })
    })
  )

  it.effect('removes one plugin override and keeps the others and the other settings', () =>
    Effect.gen(function* () {
      const stored = JSON.stringify({
        theme: 'dark',
        pluginOverrides: { notes: '/a', theme: '/b' }
      })

      const result = yield* run(stored, (store) =>
        Effect.gen(function* () {
          yield* store.clearPluginOverride('notes')
          return [yield* store.getPluginOverrides(), yield* store.getTheme()] as const
        })
      )

      assert.deepStrictEqual(result, [{ theme: '/b' }, Option.some('dark' as const)])
    })
  )
})

describe('SettingsStore projects folder', () => {
  const withStore = <A>(
    setup: ReturnType<typeof makeTestSetup>,
    use: (store: SettingsStore['Service']) => Effect.Effect<A>
  ) =>
    Effect.gen(function* () {
      return yield* use(yield* SettingsStore)
    }).pipe(Effect.provide(setup.testLayer), Effect.provide(setup.loggerLayer))

  it.effect('returns None when no projects folder was stored', () =>
    Effect.gen(function* () {
      const folder = yield* withStore(makeTestSetup(undefined), (store) =>
        store.getProjectsFolder()
      )

      assert.deepStrictEqual(folder, Option.none())
    })
  )

  it.effect('returns the stored projects folder from a store opened on the same file', () =>
    Effect.gen(function* () {
      const first = makeTestSetup(JSON.stringify({ theme: 'dark' }))
      yield* withStore(first, (store) => store.setProjectsFolder('F:/Dev'))

      const folder = yield* withStore(makeTestSetup(first.stored()), (store) =>
        store.getProjectsFolder()
      )

      assert.deepStrictEqual(folder, Option.some('F:/Dev'))
    })
  )

  it.effect('removes the projects folder key and keeps the other settings', () =>
    Effect.gen(function* () {
      const setup = makeTestSetup(JSON.stringify({ theme: 'dark', projectsFolder: 'F:/Dev' }))

      yield* withStore(setup, (store) => store.clearProjectsFolder())

      assert.deepStrictEqual(JSON.parse(setup.stored() ?? '{}'), { theme: 'dark' })
    })
  )

  it.effect('reads an empty stored projects folder as None and keeps the other settings', () =>
    Effect.gen(function* () {
      const result = yield* withStore(
        makeTestSetup(JSON.stringify({ theme: 'dark', projectsFolder: '' })),
        (store) => Effect.all([store.getProjectsFolder(), store.getTheme()])
      )

      assert.deepStrictEqual(result, [Option.none(), Option.some('dark' as const)])
    })
  )
})

describe('SettingsStore plugin renames', () => {
  const build = (initial: string) => {
    const setup = makeTestSetup(initial)
    return Effect.gen(function* () {
      const store = yield* SettingsStore
      return {
        overrides: yield* store.getPluginOverrides(),
        adapters: JSON.parse(setup.stored() ?? '{}').adapters,
        writes: setup.writes.length
      }
    }).pipe(Effect.provide(setup.testLayer), Effect.provide(setup.loggerLayer))
  }
  const preferences = { models: { opus: 'favourite' as const }, defaults: {} }

  it.effect('renames override and adapter keys of first-party plugins to their dia- names', () =>
    Effect.gen(function* () {
      const result = yield* build(
        JSON.stringify({
          pluginOverrides: { worktrees: '/src/worktrees', notes: '/src/notes' },
          adapters: { 'claude-code': preferences }
        })
      )

      assert.deepStrictEqual(
        [result.overrides, result.adapters],
        [
          { 'dia-worktrees': '/src/worktrees', notes: '/src/notes' },
          { 'dia-claude-code': preferences }
        ]
      )
    })
  )

  it.effect('keeps an old key when its dia- key already exists', () =>
    Effect.gen(function* () {
      const result = yield* build(
        JSON.stringify({ pluginOverrides: { chat: '/old', 'dia-chat': '/new' } })
      )

      assert.deepStrictEqual(result.overrides, { chat: '/old', 'dia-chat': '/new' })
    })
  )

  it.effect('writes nothing when no key needs renaming', () =>
    Effect.gen(function* () {
      const result = yield* build(JSON.stringify({ pluginOverrides: { notes: '/src/notes' } }))

      assert.strictEqual(result.writes, 0)
    })
  )
})
