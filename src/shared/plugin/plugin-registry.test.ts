import { assert, describe, it } from '@effect/vitest'
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  Logger,
  Option,
  Predicate,
  type Scope,
  Stream
} from 'effect'
import { TestClock } from 'effect/testing'
import type { PluginStartupEvent } from '../domain/startup'
import { type PluginServices, type PluginSetup, ServiceKey } from './api'
import { HookKey } from './hook-key'
import { PLUGIN_API_VERSION, type PluginInfo, type PluginManifest } from './manifest'
import {
  type LoadedPlugin,
  makePluginRegistry,
  PLUGIN_SETUP_TIME_LIMIT,
  PluginLoadError,
  type PluginLoader,
  type PluginMemoryGuard,
  PluginRestartRequiredError,
  SERVICE_USE_TIME_LIMIT,
  ServiceWithdrawnError
} from './plugin-registry'

const manifest = (name: string, overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  host: 'host.ts',
  ...overrides
})

const adapterManifest = (name: string, overrides: Partial<PluginManifest> = {}): PluginManifest =>
  manifest(name, { category: 'adapter', ...overrides })

const BACKEND_KEY = 'backend'

const plugin = (
  manifestFields: PluginManifest,
  setup?: PluginSetup<PluginServices>
): LoadedPlugin<PluginServices> => ({
  manifest: manifestFields,
  resolveSetup: Effect.succeed(Option.fromNullishOr(setup)),
  importers: []
})

const recording =
  (
    name: string,
    log: Array<string>,
    body: (ctx: PluginServices) => Effect.Effect<void, unknown, Scope.Scope> = () => Effect.void
  ): PluginSetup<PluginServices> =>
  (ctx) =>
    Effect.gen(function* () {
      log.push(`${name}:open`)
      yield* Effect.addFinalizer(() => Effect.sync(() => void log.push(`${name}:close`)))
      yield* body(ctx)
    })

const makeRegistry = (
  plugins: Record<string, LoadedPlugin<PluginServices>>,
  options: {
    readonly memory?: PluginMemoryGuard
    readonly loader?: PluginLoader<PluginServices>
    readonly onChange?: (changed: ReadonlyArray<PluginInfo>) => Effect.Effect<void>
    readonly onStartup?: (event: PluginStartupEvent) => Effect.Effect<void>
    readonly extend?: (services: PluginServices) => Effect.Effect<PluginServices, PluginLoadError>
  } = {}
) =>
  makePluginRegistry<PluginServices>({
    catalog: {
      names: () => Effect.succeed(Object.keys(plugins)),
      resolve: (name) =>
        Effect.succeed(
          Option.fromNullishOr(plugins[name]).pipe(
            Option.map(() => ({ root: name, origin: 'default' as const }))
          )
        )
    },
    loader: options.loader ?? {
      peek: (_name, root) => {
        const found = plugins[root]
        return found === undefined
          ? Effect.fail(new PluginLoadError({ message: `missing ${root}` }))
          : Effect.succeed(found.manifest)
      },
      load: (_name, root, use) => {
        const found = plugins[root]
        return found === undefined
          ? Effect.fail(new PluginLoadError({ message: `missing ${root}` }))
          : use(found)
      }
    },
    extend: options.extend ?? ((services) => Effect.succeed(services)),
    ...(options.memory === undefined ? {} : { memory: options.memory }),
    ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
    ...(options.onStartup === undefined ? {} : { onStartup: options.onStartup })
  })

const recordStartup = () => {
  const steps: Array<string> = []
  const onStartup = (event: PluginStartupEvent) =>
    Effect.sync(() => {
      switch (event._tag) {
        case 'EagerPluginsStarting':
          steps.push(`starting ${event.count}`)
          return
        case 'EagerPluginLoadStarted':
          steps.push(`${event.name} started`)
          return
        case 'EagerPluginLoadSettled':
          steps.push(`${event.name} ${event.outcome._tag}`)
          return
        case 'EagerPluginsSettled':
          steps.push('settled')
      }
    })
  return { steps, onStartup }
}

const recordChanges = (until: string) =>
  Effect.gen(function* () {
    const seen: Array<string> = []
    const reached = yield* Deferred.make<void>()
    const onChange = (changed: ReadonlyArray<PluginInfo>) =>
      Effect.gen(function* () {
        for (const info of changed) {
          const entry = `${info.name}:${info.status._tag}`
          seen.push(entry)
          if (entry === until) yield* Deferred.succeed(reached, undefined)
        }
      })
    return { seen, onChange, reached }
  })

const peekNotUsed: PluginLoader<PluginServices>['peek'] = () =>
  Effect.fail(new PluginLoadError({ message: 'peek is not used by this test' }))

const memoryGuard = (
  limit: number,
  totals: Record<string, number>,
  tracked: Array<string> = []
): PluginMemoryGuard => ({
  limit,
  used: (plugin) => Effect.succeed(totals[plugin] ?? 0),
  track: (plugin, effect) =>
    Effect.sync(() => void tracked.push(plugin)).pipe(Effect.andThen(effect))
})

const statusOf = (
  registry: {
    list: () => Effect.Effect<ReadonlyArray<{ name: string; status: { _tag: string } }>>
  },
  name: string
) =>
  registry.list().pipe(Effect.map((infos) => infos.find((info) => info.name === name)?.status._tag))

const capturingLogs = (messages: Array<unknown>) =>
  Logger.layer(
    [
      Logger.make(({ message }) => {
        messages.push(...(Array.isArray(message) ? message : [message]))
      })
    ],
    { mergeWithExisting: true }
  )

describe('plugin registry', () => {
  it.effect('releases a plugin registrations in reverse order when it unloads', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        alpha: plugin(
          manifest('alpha'),
          recording('alpha', log, () =>
            Effect.addFinalizer(() => Effect.sync(() => void log.push('alpha:inner-close')))
          )
        )
      })

      const loaded = yield* registry.load('alpha')
      const unloaded = yield* registry.unload('alpha')

      assert.deepStrictEqual(loaded.status, { _tag: 'Loaded' })
      assert.deepStrictEqual(unloaded.status, { _tag: 'Unloaded' })
      assert.deepStrictEqual(log, ['alpha:open', 'alpha:inner-close', 'alpha:close'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'closes the old scope before opening the new one when a loaded plugin loads again',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const registry = yield* makeRegistry({
          alpha: plugin(manifest('alpha'), recording('alpha', log))
        })

        yield* registry.load('alpha')
        yield* registry.load('alpha')

        assert.deepStrictEqual(log, ['alpha:open', 'alpha:close', 'alpha:open'])
      }).pipe(Effect.scoped)
  )

  it.effect('refuses a plugin built for another API version and leaves other plugins loaded', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        good: plugin(manifest('good'), recording('good', log)),
        old: plugin(manifest('old', { api: '2.0.0' }), recording('old', log))
      })
      yield* registry.load('good')

      const refused = yield* registry.load('old')

      assert.deepStrictEqual(refused.status, {
        _tag: 'Failed',
        message: `Plugin API version "2.0.0" is not supported; this dia implements "${PLUGIN_API_VERSION}"`
      })
      assert.strictEqual(yield* statusOf(registry, 'good'), 'Loaded')
      assert.deepStrictEqual(log, ['good:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('fails a first load without running setup when preparing its context fails', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry(
        { alpha: plugin(manifest('alpha'), recording('alpha', log)) },
        { extend: () => Effect.fail(new PluginLoadError({ message: 'no data directory' })) }
      )

      const loaded = yield* registry.load('alpha')

      assert.deepStrictEqual(loaded.status, { _tag: 'Failed', message: 'no data directory' })
      assert.deepStrictEqual(log, [])
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a manifest whose name differs from its plugin name', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ alpha: plugin(manifest('beta')) })

      const refused = yield* registry.load('alpha')

      assert.deepStrictEqual(refused.status, {
        _tag: 'Failed',
        message: 'Manifest name "beta" does not match the plugin directory "alpha"'
      })
    }).pipe(Effect.scoped)
  )

  it.effect('releases what a plugin registered before its setup failed and reports Failed', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        broken: plugin(
          manifest('broken'),
          recording('broken', log, () => Effect.fail('boom'))
        )
      })

      const result = yield* registry.load('broken')

      assert.deepStrictEqual(result.status, { _tag: 'Failed', message: 'boom' })
      assert.deepStrictEqual(log, ['broken:open', 'broken:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('reports Failed when a plugin cannot be loaded and again for an unknown name', () =>
    Effect.gen(function* () {
      const registry = yield* makePluginRegistry<PluginServices>({
        catalog: {
          names: () => Effect.succeed(['alpha']),
          resolve: (name) =>
            Effect.succeed(
              name === 'alpha'
                ? Option.some({ root: 'x', origin: 'override' as const })
                : Option.none()
            )
        },
        loader: {
          peek: peekNotUsed,
          load: () => Effect.fail(new PluginLoadError({ message: 'unreadable plugin.json' }))
        },
        extend: (services) => Effect.succeed(services)
      })

      const unreadable = yield* registry.load('alpha')
      const unknown = yield* registry.load('nope')

      assert.deepStrictEqual(unreadable.status, {
        _tag: 'Failed',
        message: 'unreadable plugin.json'
      })
      assert.strictEqual(unreadable.origin, 'override')
      assert.deepStrictEqual(unknown.status, { _tag: 'Failed', message: 'No plugin named "nope"' })
    }).pipe(Effect.scoped)
  )

  it.effect('holds a plugin Waiting until a plugin provides the service it injects', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        consumer: plugin(manifest('consumer', { inject: ['db'] }), recording('consumer', log)),
        provider: plugin(
          manifest('provider'),
          recording('provider', log, (ctx) => ctx.provide('db', 'connection'))
        )
      })

      const waiting = yield* registry.load('consumer')
      yield* registry.load('provider')

      assert.deepStrictEqual(waiting.status, { _tag: 'Waiting', missing: ['db'] })
      assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Loaded')
      assert.deepStrictEqual(log, ['provider:open', 'consumer:open'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'closes dependants before a provider reloads and reopens them after it provides again',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        let generation = 0
        const seen: Array<unknown> = []
        const registry = yield* makeRegistry({
          provider: plugin(manifest('provider'), (ctx) =>
            Effect.gen(function* () {
              generation += 1
              log.push(`provider:open:${generation}`)
              yield* Effect.addFinalizer(() => Effect.sync(() => void log.push('provider:close')))
              yield* ctx.provide('db', `connection-${generation}`)
            })
          ),
          consumer: plugin(manifest('consumer', { inject: ['db'] }), (ctx) =>
            Effect.gen(function* () {
              seen.push(Option.getOrUndefined(yield* ctx.inject('db')))
              log.push('consumer:open')
              yield* Effect.addFinalizer(() => Effect.sync(() => void log.push('consumer:close')))
            })
          )
        })
        yield* registry.load('provider')
        yield* registry.load('consumer')

        yield* registry.load('provider')

        assert.deepStrictEqual(log, [
          'provider:open:1',
          'consumer:open',
          'consumer:close',
          'provider:close',
          'provider:open:2',
          'consumer:open'
        ])
        assert.deepStrictEqual(seen, ['connection-1', 'connection-2'])
      }).pipe(Effect.scoped)
  )

  it.effect('emits a service key each time a plugin starts or stops providing it', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        provider: plugin(manifest('provider'), (ctx) => ctx.provide('db', 1)),
        other: plugin(manifest('other'), (ctx) => ctx.provide('cache', 2))
      })
      const collected = yield* registry.changes.pipe(
        Stream.take(3),
        Stream.runCollect,
        Effect.forkScoped({ startImmediately: true })
      )
      yield* Effect.yieldNow

      yield* registry.load('provider')
      yield* registry.load('other')
      yield* registry.unload('provider')

      assert.deepStrictEqual(yield* Fiber.join(collected), ['db', 'cache', 'db'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'sends dependants back to Waiting when their provider unloads and reopens them when it loads',
    () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry({
          provider: plugin(manifest('provider'), (ctx) => ctx.provide('db', 1)),
          consumer: plugin(manifest('consumer', { inject: ['db'] }), recording('consumer', []))
        })
        yield* registry.load('provider')
        yield* registry.load('consumer')

        yield* registry.unload('provider')

        const infos = yield* registry.list()
        assert.deepStrictEqual(
          infos.map((info) => [info.name, info.status._tag]),
          [
            ['consumer', 'Waiting'],
            ['provider', 'Unloaded']
          ]
        )
        yield* registry.load('provider')
        assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Loaded')
      }).pipe(Effect.scoped)
  )

  it.effect('fails a plugin whose setup reads a service it does not declare in inject', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        provider: plugin(manifest('provider'), (ctx) => ctx.provide('db', 'connection')),
        consumer: plugin(manifest('consumer'), (ctx) => ctx.inject('db'))
      })
      yield* registry.load('provider')

      const consumer = yield* registry.load('consumer')

      assert.deepStrictEqual(consumer.status, {
        _tag: 'Failed',
        message:
          'Plugin "consumer" reads "db" without declaring it; add "db" to "inject" in its plugin.json'
      })
      assert.strictEqual(yield* statusOf(registry, 'provider'), 'Loaded')
    }).pipe(Effect.scoped)
  )

  it.effect('lets the caller of the registry read a service a loaded plugin provides', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        provider: plugin(manifest('provider'), (ctx) => ctx.provide('db', 'connection'))
      })
      assert.deepStrictEqual(yield* registry.inject('db'), Option.none())

      yield* registry.load('provider')
      assert.deepStrictEqual(yield* registry.inject('db'), Option.some('connection'))

      yield* registry.unload('provider')
      assert.deepStrictEqual(yield* registry.inject('db'), Option.none())
    }).pipe(Effect.scoped)
  )

  it.effect('returns the replacement value after the provider reloads', () =>
    Effect.gen(function* () {
      let generation = 0
      const registry = yield* makeRegistry({
        provider: plugin(manifest('provider'), (ctx) => {
          generation += 1
          return ctx.provide('db', `connection-${generation}`)
        })
      })
      yield* registry.load('provider')
      yield* registry.load('provider')

      assert.deepStrictEqual(yield* registry.inject('db'), Option.some('connection-2'))
    }).pipe(Effect.scoped)
  )

  it.effect('fails a plugin that provides a service key another plugin already provides', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        first: plugin(manifest('first'), (ctx) => ctx.provide('db', 1)),
        second: plugin(manifest('second'), (ctx) => ctx.provide('db', 2))
      })
      yield* registry.load('first')

      const second = yield* registry.load('second')

      assert.strictEqual(second.status._tag, 'Failed')
      assert.strictEqual(yield* statusOf(registry, 'first'), 'Loaded')
    }).pipe(Effect.scoped)
  )

  it.effect('runs concurrent loads one after another', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const slow =
        (name: string): PluginSetup<PluginServices> =>
        () =>
          Effect.gen(function* () {
            log.push(`${name}:start`)
            yield* Effect.sleep(Duration.seconds(1))
            log.push(`${name}:end`)
          })
      const registry = yield* makeRegistry({
        alpha: plugin(manifest('alpha'), slow('alpha')),
        beta: plugin(manifest('beta'), slow('beta'))
      })

      const loads = yield* Effect.all([registry.load('alpha'), registry.load('beta')], {
        concurrency: 'unbounded'
      }).pipe(Effect.forkChild)
      yield* TestClock.adjust(Duration.seconds(2))
      yield* Fiber.join(loads)

      assert.deepStrictEqual(log, ['alpha:start', 'alpha:end', 'beta:start', 'beta:end'])
    }).pipe(Effect.scoped)
  )

  it.effect('leaves a fiber outside every plugin scope running through repeated reloads', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        observer: plugin(manifest('observer'), recording('observer', []))
      })
      const turn = yield* Effect.sleep(Duration.seconds(30)).pipe(
        Effect.as('finished'),
        Effect.forkChild
      )

      for (let reload = 0; reload < 20; reload++) {
        yield* registry.load('observer')
        yield* TestClock.adjust(Duration.seconds(1))
      }
      yield* registry.unload('observer')
      yield* TestClock.adjust(Duration.seconds(10))

      assert.strictEqual(yield* Fiber.join(turn), 'finished')
    }).pipe(Effect.scoped)
  )
  it.effect('does not import the entry of a plugin built for another API version', () =>
    Effect.gen(function* () {
      let imports = 0
      const registry = yield* makeRegistry({
        old: {
          manifest: manifest('old', { api: '2.0.0' }),
          resolveSetup: Effect.sync(() => {
            imports += 1
            return Option.none()
          }),
          importers: []
        }
      })

      yield* registry.load('old')

      assert.strictEqual(imports, 0)
    }).pipe(Effect.scoped)
  )

  it.effect('reports Failed with the import error when the entry cannot be imported', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        broken: {
          manifest: manifest('broken'),
          resolveSetup: Effect.fail(new PluginLoadError({ message: 'Cannot import "host.ts"' })),
          importers: []
        }
      })

      const result = yield* registry.load('broken')

      assert.deepStrictEqual(result.status, { _tag: 'Failed', message: 'Cannot import "host.ts"' })
    }).pipe(Effect.scoped)
  )

  it.effect('reports Failed when a setup function throws before returning an effect', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        thrower: plugin(manifest('thrower'), () => {
          throw new Error('sync boom')
        })
      })

      const result = yield* registry.load('thrower')

      assert.deepStrictEqual(result.status, { _tag: 'Failed', message: 'sync boom' })
    }).pipe(Effect.scoped)
  )

  describe('reloading with a failing new version', () => {
    it.effect('keeps the running version open and reports the validation failure', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('alpha')
        plugins.alpha = plugin(manifest('alpha', { api: '2.0.0' }), recording('alpha-v2', log))

        const reloaded = yield* registry.load('alpha')

        assert.deepStrictEqual(reloaded.status, {
          _tag: 'Loaded',
          reloadError: `Plugin API version "2.0.0" is not supported; this dia implements "${PLUGIN_API_VERSION}"`
        })
        assert.deepStrictEqual(log, ['alpha:open'])
      }).pipe(Effect.scoped)
    )

    it.effect('keeps the running version open when the new entry cannot be imported', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('alpha')
        plugins.alpha = {
          manifest: manifest('alpha'),
          resolveSetup: Effect.fail(new PluginLoadError({ message: 'Cannot import "host.ts"' })),
          importers: []
        }

        const reloaded = yield* registry.load('alpha')

        assert.deepStrictEqual(reloaded.status, {
          _tag: 'Loaded',
          reloadError: 'Cannot import "host.ts"'
        })
        assert.deepStrictEqual(log, ['alpha:open'])
      }).pipe(Effect.scoped)
    )

    it.effect('keeps the previous version when preparing the new context fails', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        let extensions = 0
        const registry = yield* makeRegistry(
          { alpha: plugin(manifest('alpha'), recording('alpha', log)) },
          {
            extend: (services) => {
              extensions += 1
              return extensions === 2
                ? Effect.fail(new PluginLoadError({ message: 'no data directory' }))
                : Effect.succeed(services)
            }
          }
        )
        yield* registry.load('alpha')

        const reloaded = yield* registry.load('alpha')

        assert.deepStrictEqual(reloaded.status, {
          _tag: 'Loaded',
          reloadError: 'no data directory'
        })
        assert.deepStrictEqual(log, ['alpha:open', 'alpha:close', 'alpha:open'])
      }).pipe(Effect.scoped)
    )

    it.effect(
      'reopens the previous setup when the new setup fails after the old scope closed',
      () =>
        Effect.gen(function* () {
          const log: Array<string> = []
          const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
          const registry = yield* makeRegistry(plugins)
          yield* registry.load('alpha')
          plugins.alpha = plugin(
            manifest('alpha'),
            recording('alpha-v2', log, () => Effect.fail('boom'))
          )

          const reloaded = yield* registry.load('alpha')

          assert.deepStrictEqual(reloaded.status, { _tag: 'Loaded', reloadError: 'boom' })
          assert.deepStrictEqual(log, [
            'alpha:open',
            'alpha:close',
            'alpha-v2:open',
            'alpha-v2:close',
            'alpha:open'
          ])
        }).pipe(Effect.scoped)
    )

    it.effect('clears the reload error once a later reload succeeds', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('alpha')
        plugins.alpha = plugin(manifest('alpha', { api: '2.0.0' }))
        yield* registry.load('alpha')
        plugins.alpha = plugin(manifest('alpha'), recording('alpha-v3', log))

        const reloaded = yield* registry.load('alpha')

        assert.deepStrictEqual(reloaded.status, { _tag: 'Loaded' })
      }).pipe(Effect.scoped)
    )

    it.effect('reports Failed when the first version of a plugin fails to open', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry({
          alpha: plugin(
            manifest('alpha'),
            recording('alpha', [], () => Effect.fail('boom'))
          )
        })

        const result = yield* registry.load('alpha')

        assert.deepStrictEqual(result.status, { _tag: 'Failed', message: 'boom' })
      }).pipe(Effect.scoped)
    )

    it.effect('reopens dependants after the previous provider setup comes back', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = {
          provider: plugin(
            manifest('provider'),
            recording('provider', log, (ctx) => ctx.provide('db', 1))
          ),
          consumer: plugin(manifest('consumer', { inject: ['db'] }), recording('consumer', log))
        }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('provider')
        yield* registry.load('consumer')
        plugins.provider = plugin(
          manifest('provider'),
          recording('provider-v2', log, () => Effect.fail('boom'))
        )

        yield* registry.load('provider')

        assert.strictEqual(yield* statusOf(registry, 'provider'), 'Loaded')
        assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Loaded')
        assert.deepStrictEqual(log.slice(-3), [
          'provider-v2:close',
          'provider:open',
          'consumer:open'
        ])
      }).pipe(Effect.scoped)
    )

    it.effect('tells the loader the load failed so it restores its own state', () =>
      Effect.gen(function* () {
        const outcomes: Array<string> = []
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', [])) }
        const loader: PluginLoader<PluginServices> = {
          peek: peekNotUsed,
          load: (_name, root, use) =>
            use(plugins.alpha).pipe(
              Effect.tapCause(() => Effect.sync(() => void outcomes.push(`${root}:rolled-back`))),
              Effect.tap(() => Effect.sync(() => void outcomes.push(`${root}:committed`)))
            )
        }
        const registry = yield* makeRegistry(plugins, { loader })

        yield* registry.load('alpha')
        plugins.alpha = plugin(manifest('alpha', { api: '2.0.0' }))
        yield* registry.load('alpha')

        assert.deepStrictEqual(outcomes, ['alpha:committed', 'alpha:rolled-back'])
      }).pipe(Effect.scoped)
    )
  })

  describe('restart required', () => {
    it.effect('reports a changed dependency and keeps the running version open', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
        let changedDependency = false
        const loader: PluginLoader<PluginServices> = {
          peek: peekNotUsed,
          load: (_name, _root, use) =>
            changedDependency
              ? Effect.fail(
                  new PluginRestartRequiredError({
                    reason: 'dependency',
                    message: 'shared.ts changed'
                  })
                )
              : use(plugins.alpha)
        }
        const registry = yield* makeRegistry(plugins, { loader })
        yield* registry.load('alpha')
        changedDependency = true

        const reloaded = yield* registry.load('alpha')

        assert.deepStrictEqual(reloaded.status, {
          _tag: 'RestartRequired',
          reason: 'dependency',
          message: 'shared.ts changed'
        })
        assert.deepStrictEqual(log, ['alpha:open'])
      }).pipe(Effect.scoped)
    )

    it.effect('refuses a load at the memory limit without calling the loader', () =>
      Effect.gen(function* () {
        let loaderCalls = 0
        const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', [])) }
        const loader: PluginLoader<PluginServices> = {
          peek: peekNotUsed,
          load: (_name, _root, use) => {
            loaderCalls += 1
            return use(plugins.alpha)
          }
        }
        const registry = yield* makeRegistry(plugins, {
          loader,
          memory: memoryGuard(100, { alpha: 100 })
        })

        const result = yield* registry.load('alpha')

        assert.strictEqual(result.status._tag, 'RestartRequired')
        assert.strictEqual(
          result.status._tag === 'RestartRequired' ? result.status.reason : undefined,
          'memory'
        )
        assert.strictEqual(loaderCalls, 0)
      }).pipe(Effect.scoped)
    )

    it.effect('still loads a plugin one byte under the memory limit', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry(
          { alpha: plugin(manifest('alpha'), recording('alpha', [])) },
          { memory: memoryGuard(100, { alpha: 99 }) }
        )

        const result = yield* registry.load('alpha')

        assert.strictEqual(result.status._tag, 'Loaded')
      }).pipe(Effect.scoped)
    )

    it.effect('unloads a plugin that is at the memory limit', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const totals: Record<string, number> = { alpha: 0 }
        const registry = yield* makeRegistry(
          { alpha: plugin(manifest('alpha'), recording('alpha', log)) },
          { memory: memoryGuard(100, totals) }
        )
        yield* registry.load('alpha')
        totals.alpha = 100
        yield* registry.load('alpha')

        const unloaded = yield* registry.unload('alpha')

        assert.strictEqual(unloaded.status._tag, 'Unloaded')
        assert.deepStrictEqual(log, ['alpha:open', 'alpha:close'])
      }).pipe(Effect.scoped)
    )

    it.effect('tracks the memory of each load and unload under the plugin name', () =>
      Effect.gen(function* () {
        const tracked: Array<string> = []
        const registry = yield* makeRegistry(
          { alpha: plugin(manifest('alpha')), beta: plugin(manifest('beta')) },
          { memory: memoryGuard(100, {}, tracked) }
        )

        yield* registry.load('alpha')
        yield* registry.load('beta')
        yield* registry.unload('alpha')

        assert.deepStrictEqual(tracked, ['alpha', 'beta', 'alpha'])
      }).pipe(Effect.scoped)
    )

    it.effect('reports each plugin memory total in its info', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry(
          { alpha: plugin(manifest('alpha')), beta: plugin(manifest('beta')) },
          { memory: memoryGuard(100, { alpha: 40, beta: 7 }) }
        )
        yield* registry.load('alpha')
        yield* registry.load('beta')

        const infos = yield* registry.list()

        assert.deepStrictEqual(
          infos.map((info) => [info.name, info.memoryBytes]),
          [
            ['alpha', 40],
            ['beta', 7]
          ]
        )
      }).pipe(Effect.scoped)
    )
  })

  describe('startup', () => {
    it.effect('resolves once the eager plugins settle while a lazy plugin is still loading', () =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const changes = yield* recordChanges('slow:Loaded')
        const registry = yield* makeRegistry(
          {
            core: plugin(manifest('core', { load: 'eager' }), recording('core', [])),
            slow: plugin(manifest('slow'), () => Deferred.await(gate))
          },
          { onChange: changes.onChange }
        )

        yield* registry.start()

        assert.strictEqual(yield* statusOf(registry, 'core'), 'Loaded')
        assert.strictEqual(yield* statusOf(registry, 'slow'), 'Loading')
        yield* Deferred.succeed(gate, undefined)
        yield* Deferred.await(changes.reached)
        assert.strictEqual(yield* statusOf(registry, 'slow'), 'Loaded')
      }).pipe(Effect.scoped)
    )

    it.effect(
      'loads an eager plugin after the later-named eager plugin whose service it injects',
      () =>
        Effect.gen(function* () {
          const log: Array<string> = []
          const registry = yield* makeRegistry({
            consumer: plugin(
              manifest('consumer', { load: 'eager', inject: ['db'] }),
              recording('consumer', log)
            ),
            provider: plugin(
              manifest('provider', { load: 'eager' }),
              recording('provider', log, (ctx) => ctx.provide('db', 'connection'))
            )
          })

          yield* registry.start()

          assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Loaded')
          assert.deepStrictEqual(log, ['provider:open', 'consumer:open'])
        }).pipe(Effect.scoped)
    )

    it.effect('reports every plugin as Loading first, then each as it settles, eager first', () =>
      Effect.gen(function* () {
        const changes = yield* recordChanges('alpha:Loaded')
        const registry = yield* makeRegistry(
          {
            alpha: plugin(manifest('alpha'), recording('alpha', [])),
            core: plugin(manifest('core', { load: 'eager' }), recording('core', []))
          },
          { onChange: changes.onChange }
        )

        yield* registry.start()
        yield* Deferred.await(changes.reached)

        assert.deepStrictEqual(changes.seen, [
          'alpha:Loading',
          'core:Loading',
          'core:Loaded',
          'alpha:Loaded'
        ])
      }).pipe(Effect.scoped)
    )

    it.effect(
      'reports the eager count, each eager load and its outcome in order, then the end',
      () =>
        Effect.gen(function* () {
          const startup = recordStartup()
          const registry = yield* makeRegistry(
            {
              'a-core': plugin(
                manifest('a-core', { load: 'eager' }),
                recording('a-core', [], () => Effect.fail('boom'))
              ),
              'b-core': plugin(manifest('b-core', { load: 'eager' }), recording('b-core', [])),
              later: plugin(manifest('later'), recording('later', [])),
              opt: plugin(manifest('opt', { load: 'manual' }), recording('opt', []))
            },
            { onStartup: startup.onStartup }
          )

          yield* registry.start()

          assert.deepStrictEqual(startup.steps, [
            'starting 2',
            'a-core started',
            'a-core Failed',
            'b-core started',
            'b-core Loaded',
            'settled'
          ])
        }).pipe(Effect.scoped)
    )

    it.effect('reports an eager plugin unloaded before startup reaches it as Skipped', () =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const firstOpened = yield* Deferred.make<void>()
        const startup = recordStartup()
        const registry = yield* makeRegistry(
          {
            'a-core': plugin(manifest('a-core', { load: 'eager' }), () =>
              Deferred.succeed(firstOpened, undefined).pipe(Effect.andThen(Deferred.await(gate)))
            ),
            'b-core': plugin(manifest('b-core', { load: 'eager' }), recording('b-core', []))
          },
          { onStartup: startup.onStartup }
        )

        const starting = yield* Effect.forkChild(registry.start())
        yield* Deferred.await(firstOpened)
        const unloading = yield* Effect.forkChild(registry.unload('b-core'))
        yield* Effect.yieldNow
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(starting)
        yield* Fiber.join(unloading)

        assert.include(startup.steps, 'b-core Skipped')
      }).pipe(Effect.scoped)
    )

    it.effect('finishes startup when reporting a startup step fails', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry(
          { core: plugin(manifest('core', { load: 'eager' }), recording('core', [])) },
          { onStartup: () => Effect.die(new Error('main is gone')) }
        )

        yield* registry.start()

        assert.strictEqual(yield* statusOf(registry, 'core'), 'Loaded')
      }).pipe(Effect.scoped)
    )

    it.effect('leaves a manual plugin Unloaded and never runs its setup at startup', () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const changes = yield* recordChanges('lazy:Loaded')
        const registry = yield* makeRegistry(
          {
            lazy: plugin(manifest('lazy'), recording('lazy', [])),
            opt: plugin(manifest('opt', { load: 'manual' }), recording('opt', log))
          },
          { onChange: changes.onChange }
        )

        yield* registry.start()
        yield* Deferred.await(changes.reached)

        assert.strictEqual(yield* statusOf(registry, 'opt'), 'Unloaded')
        assert.deepStrictEqual(log, [])
        assert.isFalse(changes.seen.includes('opt:Loading'))
      }).pipe(Effect.scoped)
    )

    it.effect('loads a manual plugin when load is called after startup', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry({
          opt: plugin(manifest('opt', { load: 'manual' }), recording('opt', []))
        })
        yield* registry.start()

        yield* registry.load('opt')

        assert.strictEqual(yield* statusOf(registry, 'opt'), 'Loaded')
      }).pipe(Effect.scoped)
    )

    it.effect('does not stop the other eager plugins when one eager plugin fails', () =>
      Effect.gen(function* () {
        const registry = yield* makeRegistry({
          'a-core': plugin(
            manifest('a-core', { load: 'eager' }),
            recording('a-core', [], () => Effect.fail('boom'))
          ),
          'b-core': plugin(manifest('b-core', { load: 'eager' }), recording('b-core', []))
        })

        yield* registry.start()

        assert.strictEqual(yield* statusOf(registry, 'a-core'), 'Failed')
        assert.strictEqual(yield* statusOf(registry, 'b-core'), 'Loaded')
      }).pipe(Effect.scoped)
    )

    it.effect(
      'loads a plugin lazily when its manifest cannot be read, and reports the failure',
      () =>
        Effect.gen(function* () {
          const changes = yield* recordChanges('broken:Failed')
          const registry = yield* makeRegistry(
            { broken: plugin(manifest('broken')) },
            {
              onChange: changes.onChange,
              loader: {
                peek: () => Effect.fail(new PluginLoadError({ message: 'unreadable plugin.json' })),
                load: () => Effect.fail(new PluginLoadError({ message: 'unreadable plugin.json' }))
              }
            }
          )

          yield* registry.start()
          yield* Deferred.await(changes.reached)

          assert.strictEqual(yield* statusOf(registry, 'broken'), 'Failed')
        }).pipe(Effect.scoped)
    )

    it.effect('skips a queued plugin that was unloaded before its turn', () =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const log: Array<string> = []
        const changes = yield* recordChanges('c-last:Loaded')
        const registry = yield* makeRegistry(
          {
            'a-slow': plugin(manifest('a-slow'), () => Deferred.await(gate)),
            'b-late': plugin(manifest('b-late'), recording('b-late', log)),
            'c-last': plugin(manifest('c-last'))
          },
          { onChange: changes.onChange }
        )
        yield* registry.start()
        const unloading = yield* Effect.forkChild(registry.unload('b-late'))
        yield* Effect.yieldNow

        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(unloading)
        yield* Deferred.await(changes.reached)

        assert.strictEqual(yield* statusOf(registry, 'b-late'), 'Unloaded')
        assert.deepStrictEqual(log, [])
      }).pipe(Effect.scoped)
    )

    it.effect(
      'reports Loading then Loaded for a plugin loaded on request, and nothing for a reload',
      () =>
        Effect.gen(function* () {
          const changes = yield* recordChanges('alpha:Loaded')
          const registry = yield* makeRegistry(
            { alpha: plugin(manifest('alpha'), recording('alpha', [])) },
            { onChange: changes.onChange }
          )

          yield* registry.load('alpha')
          const afterFirstLoad = [...changes.seen]
          yield* registry.load('alpha')

          assert.deepStrictEqual(afterFirstLoad, ['alpha:Loading', 'alpha:Loaded'])
          assert.deepStrictEqual(changes.seen, afterFirstLoad)
        }).pipe(Effect.scoped)
    )
  })

  it.effect('reports the root a plugin loaded from', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ alpha: plugin(manifest('alpha')) })

      const loaded = yield* registry.load('alpha')

      assert.strictEqual(loaded.root, 'alpha')
    }).pipe(Effect.scoped)
  )

  const providesBackend =
    (name: string, log: Array<string>): PluginSetup<PluginServices> =>
    (ctx) =>
      recording(name, log, () => ctx.provide(BACKEND_KEY, name))(ctx)

  it.effect('unloads an adapter like any other plugin', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        agent: plugin(adapterManifest('agent'), providesBackend('agent', log))
      })
      yield* registry.load('agent')

      const unloaded = yield* registry.unload('agent')

      assert.deepStrictEqual(unloaded.status, { _tag: 'Unloaded' })
      assert.deepStrictEqual(log, ['agent:open', 'agent:close'])
      assert.deepStrictEqual(yield* registry.inject(BACKEND_KEY), Option.none())
    }).pipe(Effect.scoped)
  )

  it.effect('reloads a running adapter, closing it and running its setup again', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        agent: plugin(adapterManifest('agent'), providesBackend('agent', log))
      })
      yield* registry.load('agent')

      const reloaded = yield* registry.load('agent')

      assert.deepStrictEqual(reloaded.status, { _tag: 'Loaded' })
      assert.deepStrictEqual(log, ['agent:open', 'agent:close', 'agent:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('lets an adapter read a service it declares in inject', () =>
    Effect.gen(function* () {
      const read: Array<Option.Option<unknown>> = []
      const registry = yield* makeRegistry({
        db: plugin(manifest('db'), (ctx) => ctx.provide('db', 'connection')),
        agent: plugin(adapterManifest('agent', { inject: ['db'] }), (ctx) =>
          ctx.inject('db').pipe(Effect.tap((value) => Effect.sync(() => read.push(value))))
        )
      })
      yield* registry.load('db')

      const agent = yield* registry.load('agent')

      assert.deepStrictEqual(agent.status, { _tag: 'Loaded' })
      assert.deepStrictEqual(read, [Option.some('connection')])
    }).pipe(Effect.scoped)
  )

  it.effect('loads an adapter whose previous load failed', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins = {
        agent: plugin(adapterManifest('agent'), () => Effect.fail('boom'))
      }
      const registry = yield* makeRegistry(plugins)
      const failed = yield* registry.load('agent')
      plugins.agent = plugin(adapterManifest('agent'), providesBackend('agent', log))

      const retried = yield* registry.load('agent')

      assert.strictEqual(failed.status._tag, 'Failed')
      assert.strictEqual(failed.category, 'adapter')
      assert.deepStrictEqual(retried.status, { _tag: 'Loaded' })
      assert.deepStrictEqual(log, ['agent:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('lists the keys a running plugin provides, sorted, and none after it unloads', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        alpha: plugin(manifest('alpha'), (ctx) =>
          Effect.gen(function* () {
            yield* ctx.provide('zeta', 1)
            yield* ctx.provide('beta', 2)
          })
        )
      })
      const providesOfAlpha = registry
        .list()
        .pipe(Effect.map((infos) => infos.find((info) => info.name === 'alpha')?.provides))

      yield* registry.load('alpha')
      const whileLoaded = yield* providesOfAlpha
      const unloaded = yield* registry.unload('alpha')

      assert.deepStrictEqual(whileLoaded, ['beta', 'zeta'])
      assert.deepStrictEqual(unloaded.provides, [])
      assert.deepStrictEqual(yield* providesOfAlpha, [])
    }).pipe(Effect.scoped)
  )

  it.effect('lists the category of a plugin that has not loaded', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        agent: plugin(adapterManifest('agent')),
        alpha: plugin(manifest('alpha'))
      })

      const infos = yield* registry.list()

      assert.deepStrictEqual(
        infos.map((info) => [info.name, info.category]),
        [
          ['agent', 'adapter'],
          ['alpha', 'feature']
        ]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('loads an adapter whose manifest says eager before start resolves', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        agent: plugin(adapterManifest('agent', { load: 'eager' }), providesBackend('agent', []))
      })

      yield* registry.start()

      assert.strictEqual(yield* statusOf(registry, 'agent'), 'Loaded')
    }).pipe(Effect.scoped)
  )
})

describe('plugin setup time limit', () => {
  const timedOut = (name: string, stage: 'import' | 'setup') =>
    `Plugin "${name}" did not finish its ${stage} within 10s`

  const loadPastTheLimit = (
    registry: { readonly load: (name: string) => Effect.Effect<PluginInfo> },
    name: string
  ) =>
    Effect.gen(function* () {
      const loading = yield* Effect.forkChild(registry.load(name))
      yield* TestClock.adjust(PLUGIN_SETUP_TIME_LIMIT)
      return yield* Fiber.join(loading)
    })

  it.effect('fails a first load whose setup never finishes and lets the next load run', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        stuck: plugin(manifest('stuck'), () => Effect.never),
        healthy: plugin(manifest('healthy'), () => Effect.void)
      })

      const stuck = yield* loadPastTheLimit(registry, 'stuck')
      const healthy = yield* registry.load('healthy')

      assert.deepStrictEqual(
        [stuck.status, healthy.status._tag],
        [{ _tag: 'Failed', message: timedOut('stuck', 'setup') }, 'Loaded']
      )
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the running version open when the new entry import never finishes', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins = { alpha: plugin(manifest('alpha'), recording('alpha', log)) }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('alpha')
      plugins.alpha = { manifest: manifest('alpha'), resolveSetup: Effect.never, importers: [] }

      const reloaded = yield* loadPastTheLimit(registry, 'alpha')

      assert.deepStrictEqual(
        [reloaded.status, log],
        [{ _tag: 'Loaded', reloadError: timedOut('alpha', 'import') }, ['alpha:open']]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('reopens the previous version when the new setup never finishes', () =>
    Effect.gen(function* () {
      const plugins = { alpha: plugin(manifest('alpha'), () => Effect.void) }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('alpha')
      plugins.alpha = plugin(manifest('alpha'), () => Effect.never)

      const reloaded = yield* loadPastTheLimit(registry, 'alpha')

      assert.deepStrictEqual(reloaded.status, {
        _tag: 'Loaded',
        reloadError: timedOut('alpha', 'setup')
      })
    }).pipe(Effect.scoped)
  )

  it.effect('runs the finalizers a timed-out setup registered', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        alpha: plugin(
          manifest('alpha'),
          recording('alpha', log, () => Effect.never)
        )
      })

      yield* loadPastTheLimit(registry, 'alpha')

      assert.deepStrictEqual(log, ['alpha:open', 'alpha:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('fails a setup stuck in an uninterruptible region once the limit passes', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({
        stuck: plugin(manifest('stuck'), () => Effect.uninterruptible(Effect.never))
      })

      const stuck = yield* loadPastTheLimit(registry, 'stuck')

      assert.deepStrictEqual(stuck.status, { _tag: 'Failed', message: timedOut('stuck', 'setup') })
    }).pipe(Effect.scoped)
  )

  it.effect('stops a fiber a timed-out setup forked before it provides a service', () =>
    Effect.gen(function* () {
      const providesLater = Duration.sum(PLUGIN_SETUP_TIME_LIMIT, Duration.seconds(5))
      const registry = yield* makeRegistry({
        alpha: plugin(manifest('alpha'), (ctx) =>
          Effect.gen(function* () {
            yield* Effect.forkScoped(
              Effect.sleep(providesLater).pipe(Effect.andThen(ctx.provide('late', 1)))
            )
            return yield* Effect.never
          })
        )
      })

      yield* loadPastTheLimit(registry, 'alpha')
      yield* TestClock.adjust(providesLater)

      assert.deepStrictEqual(yield* registry.inject('late'), Option.none())
    }).pipe(Effect.scoped)
  )

  it.effect(
    'keeps the reopened version service when a timed-out uninterruptible setup provides it later',
    () =>
      Effect.gen(function* () {
        const providesLater = Duration.sum(PLUGIN_SETUP_TIME_LIMIT, Duration.seconds(5))
        const plugins = {
          alpha: plugin(manifest('alpha'), (ctx) => ctx.provide('svc', 'previous'))
        }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('alpha')
        plugins.alpha = plugin(manifest('alpha'), (ctx) =>
          Effect.uninterruptible(
            Effect.sleep(providesLater).pipe(Effect.andThen(ctx.provide('svc', 'abandoned')))
          )
        )

        yield* loadPastTheLimit(registry, 'alpha')
        yield* TestClock.adjust(providesLater)

        assert.deepStrictEqual(yield* registry.inject('svc'), Option.some('previous'))
      }).pipe(Effect.scoped)
  )
})

describe('service leases', () => {
  const providing = (log: Array<string>, value: unknown = 'value') =>
    plugin(
      manifest('provider'),
      recording('provider', log, (ctx) => ctx.provide('svc', value))
    )

  const withdrawn = new ServiceWithdrawnError({
    key: 'svc',
    plugin: 'provider',
    message: 'The "provider" plugin closed while a call using "svc" was running'
  })

  it.effect('closes a provider only after a running use of its service ends', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const gate = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({ provider: providing(log) })
      yield* registry.load('provider')
      const using = yield* Effect.forkChild(
        registry.use('svc', (value) => Deferred.await(gate).pipe(Effect.as(value))),
        { startImmediately: true }
      )
      const unloading = yield* Effect.forkChild(registry.unload('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow
      const beforeTheUseEnds = [...log]

      yield* Deferred.succeed(gate, undefined)

      assert.deepStrictEqual(beforeTheUseEnds, ['provider:open'])
      assert.deepStrictEqual(yield* Fiber.join(using), Option.some('value'))
      assert.strictEqual((yield* Fiber.join(unloading)).status._tag, 'Unloaded')
      assert.deepStrictEqual(log, ['provider:open', 'provider:close'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'interrupts a use that outlives the time limit, logs it and finishes the unload',
    () => {
      const messages: Array<unknown> = []
      return Effect.gen(function* () {
        const log: Array<string> = []
        const registry = yield* makeRegistry({ provider: providing(log) })
        yield* registry.load('provider')
        const using = yield* Effect.forkChild(
          registry.use('svc', () => Effect.never),
          {
            startImmediately: true
          }
        )
        const unloading = yield* Effect.forkChild(registry.unload('provider'), {
          startImmediately: true
        })
        yield* Effect.yieldNow

        yield* TestClock.adjust(SERVICE_USE_TIME_LIMIT)

        assert.strictEqual((yield* Fiber.join(unloading)).status._tag, 'Unloaded')
        assert.deepStrictEqual(log, ['provider:open', 'provider:close'])
        assert.deepStrictEqual(yield* Fiber.join(using).pipe(Effect.flip), withdrawn)
        assert.include(messages, 'Interrupted calls that still used a closing plugin')
      }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
    }
  )

  it.effect('returns from a withdrawn use whose call cannot be interrupted', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ provider: providing([]) })
      yield* registry.load('provider')
      const using = yield* Effect.forkChild(
        registry.use('svc', () => Effect.uninterruptible(Effect.never)),
        { startImmediately: true }
      )
      const unloading = yield* Effect.forkChild(registry.unload('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow

      yield* TestClock.adjust(SERVICE_USE_TIME_LIMIT)

      assert.deepStrictEqual(yield* Fiber.join(using).pipe(Effect.flip), withdrawn)
      assert.strictEqual((yield* Fiber.join(unloading)).status._tag, 'Unloaded')
    }).pipe(Effect.scoped)
  )

  it.effect('returns None without calling f after the provider unloaded', () =>
    Effect.gen(function* () {
      let calls = 0
      const registry = yield* makeRegistry({ provider: providing([]) })
      yield* registry.load('provider')
      yield* registry.unload('provider')

      const result = yield* registry.use('svc', () => Effect.sync(() => ++calls))

      assert.deepStrictEqual([result, calls], [Option.none(), 0])
    }).pipe(Effect.scoped)
  )

  it.effect('returns None without calling f while the provider is closing', () =>
    Effect.gen(function* () {
      let calls = 0
      const gate = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({ provider: providing([]) })
      yield* registry.load('provider')
      yield* Effect.forkChild(
        registry.use('svc', () => Deferred.await(gate)),
        {
          startImmediately: true
        }
      )
      yield* Effect.forkChild(registry.unload('provider'), { startImmediately: true })
      yield* Effect.yieldNow

      const result = yield* registry.use('svc', () => Effect.sync(() => ++calls))

      assert.deepStrictEqual([result, calls], [Option.none(), 0])
      yield* Deferred.succeed(gate, undefined)
    }).pipe(Effect.scoped)
  )

  it.effect('reloads a provider only after a running use of its service ends', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const gate = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({ provider: providing(log) })
      yield* registry.load('provider')
      yield* Effect.forkChild(
        registry.use('svc', () => Deferred.await(gate)),
        {
          startImmediately: true
        }
      )
      const reloading = yield* Effect.forkChild(registry.load('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow
      const beforeTheUseEnds = [...log]

      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(reloading)

      assert.deepStrictEqual(beforeTheUseEnds, ['provider:open'])
      assert.deepStrictEqual(log, ['provider:open', 'provider:close', 'provider:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('serves the rolled-back version after a reload whose new setup fails', () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const plugins = { provider: providing([], 'previous') }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('provider')
      const using = yield* Effect.forkChild(
        registry.use('svc', (value) => Deferred.await(gate).pipe(Effect.as(value))),
        { startImmediately: true }
      )
      plugins.provider = plugin(manifest('provider'), () => Effect.fail('broken'))
      const reloading = yield* Effect.forkChild(registry.load('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow

      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(reloading)

      assert.deepStrictEqual(yield* Fiber.join(using), Option.some('previous'))
      assert.deepStrictEqual(
        yield* registry.use('svc', (value) => Effect.succeed(value)),
        Option.some('previous')
      )
    }).pipe(Effect.scoped)
  )

  it.effect('passes a failure of f to the caller unchanged', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ provider: providing([]) })
      yield* registry.load('provider')

      const failure = yield* registry
        .use('svc', () => Effect.fail('push rejected'))
        .pipe(Effect.flip)

      assert.strictEqual(failure, 'push rejected')
    }).pipe(Effect.scoped)
  )

  it.effect('stops f and releases the lease when the caller of use is interrupted', () =>
    Effect.gen(function* () {
      const stopped = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({ provider: providing([]) })
      yield* registry.load('provider')
      const using = yield* Effect.forkChild(
        registry.use('svc', () =>
          Effect.never.pipe(Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)))
        ),
        { startImmediately: true }
      )

      yield* Fiber.interrupt(using)
      const unloaded = yield* registry.unload('provider')
      yield* Deferred.await(stopped)

      assert.strictEqual(unloaded.status._tag, 'Unloaded')
    }).pipe(Effect.scoped)
  )

  it.effect('closes a dependant after its own running use ends and then its provider', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const gate = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({
        provider: plugin(
          manifest('provider'),
          recording('provider', log, (ctx) => ctx.provide('db', 'connection'))
        ),
        consumer: plugin(
          manifest('consumer', { inject: ['db'] }),
          recording('consumer', log, (ctx) => ctx.provide('ui', 'panel'))
        )
      })
      yield* registry.load('provider')
      yield* registry.load('consumer')
      yield* Effect.forkChild(
        registry.use('ui', () => Deferred.await(gate)),
        {
          startImmediately: true
        }
      )
      const unloading = yield* Effect.forkChild(registry.unload('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow
      const beforeTheUseEnds = [...log]

      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(unloading)

      assert.deepStrictEqual(beforeTheUseEnds, ['provider:open', 'consumer:open'])
      assert.deepStrictEqual(log, [
        'provider:open',
        'consumer:open',
        'consumer:close',
        'provider:close'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('closes a failed setup only after a running use of a key it provided ends', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const setupGate = yield* Deferred.make<void>()
      const useGate = yield* Deferred.make<void>()
      const registry = yield* makeRegistry({
        provider: plugin(
          manifest('provider'),
          recording('provider', log, (ctx) =>
            Effect.gen(function* () {
              yield* ctx.provide('svc', 'value')
              yield* Deferred.await(setupGate)
              return yield* Effect.fail('setup broke')
            })
          )
        )
      })
      const loading = yield* Effect.forkChild(registry.load('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow
      yield* Effect.forkChild(
        registry.use('svc', () => Deferred.await(useGate)),
        {
          startImmediately: true
        }
      )
      yield* Deferred.succeed(setupGate, undefined)
      yield* Effect.yieldNow
      const beforeTheUseEnds = [...log]

      yield* Deferred.succeed(useGate, undefined)
      const loaded = yield* Fiber.join(loading)

      assert.deepStrictEqual(beforeTheUseEnds, ['provider:open'])
      assert.deepStrictEqual(loaded.status, { _tag: 'Failed', message: 'setup broke' })
      assert.deepStrictEqual(log, ['provider:open', 'provider:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('still closes a plugin when its unload is interrupted while it waits', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({ provider: providing(log) })
      yield* registry.load('provider')
      yield* Effect.forkChild(
        registry.use('svc', () => Effect.never),
        { startImmediately: true }
      )
      const unloading = yield* Effect.forkChild(registry.unload('provider'), {
        startImmediately: true
      })
      yield* Effect.yieldNow

      yield* Fiber.interrupt(unloading)

      assert.deepStrictEqual(log, ['provider:open', 'provider:close'])
      assert.deepStrictEqual(
        yield* registry.use('svc', (value) => Effect.succeed(value)),
        Option.none()
      )
    }).pipe(Effect.scoped)
  )
})

describe('whenProvided', () => {
  const provider = (name: string, log: Array<string>, value: unknown) =>
    plugin(
      manifest(name),
      recording(name, log, (ctx) => ctx.provide(name, value))
    )

  const child =
    (
      label: string,
      log: Array<string>,
      body: Effect.Effect<void, unknown, Scope.Scope> = Effect.void
    ) =>
    (services: Record<string, unknown>) =>
      Effect.gen(function* () {
        log.push(`${label}:open:${Object.values(services).join(',')}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => void log.push(`${label}:close`)))
        yield* body
      })

  const watchingOrg = (log: Array<string>, overrides: Partial<PluginManifest> = {}) =>
    plugin(
      manifest('overview', overrides),
      recording('overview', log, (ctx) => ctx.whenProvided(['org'], child('child', log)))
    )

  const closedSetupLog = 'Closed a setup because a service it waits for is closing'

  const probeLater = <E extends { readonly _tag: string }>(
    gate: Deferred.Deferred<void>,
    outcome: Deferred.Deferred<string>,
    probe: Effect.Effect<void, E, Scope.Scope>
  ) =>
    Effect.forkScoped(
      Deferred.await(gate).pipe(
        Effect.andThen(
          Effect.match(probe, { onFailure: (error) => error._tag, onSuccess: () => 'accepted' })
        ),
        Effect.flatMap((result) => Deferred.succeed(outcome, result))
      )
    )

  it.effect('runs the setup once the provider loads after the plugin', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        overview: watchingOrg(log),
        org: provider('org', log, 'v1')
      })

      yield* registry.load('overview')
      const beforeTheProvider = [...log]
      yield* registry.load('org')

      assert.deepStrictEqual(beforeTheProvider, ['overview:open'])
      assert.deepStrictEqual(log, ['overview:open', 'org:open', 'child:open:v1'])
    }).pipe(Effect.scoped)
  )

  it.effect('closes the child before its provider when the registry scope closes', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      yield* Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* makeRegistry({
            overview: watchingOrg(log),
            org: provider('org', log, 'v1')
          })
          yield* registry.load('overview')
          yield* registry.load('org')
        })
      )

      assert.deepStrictEqual(log.slice(3), ['child:close', 'org:close', 'overview:close'])
    })
  )

  it.effect(
    'closes the child before the provider unloads and runs it again when the provider returns',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins = { overview: watchingOrg(log), org: provider('org', log, 'v1') }
        const registry = yield* makeRegistry(plugins)
        yield* registry.load('overview')
        yield* registry.load('org')

        yield* registry.unload('org')
        const whileUnloaded = [...log]
        plugins.org = provider('org', log, 'v2')
        yield* registry.load('org')

        assert.deepStrictEqual(whileUnloaded.slice(3), ['child:close', 'org:close'])
        assert.strictEqual(yield* statusOf(registry, 'overview'), 'Loaded')
        assert.deepStrictEqual(log.slice(5), ['org:open', 'child:open:v2'])
      }).pipe(Effect.scoped)
  )

  it.effect('closes the child before the old provider and runs it once against a reload', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins = { overview: watchingOrg(log), org: provider('org', log, 'v1') }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('overview')
      yield* registry.load('org')

      plugins.org = provider('org', log, 'v2')
      yield* registry.load('org')

      assert.deepStrictEqual(log.slice(3), [
        'child:close',
        'org:close',
        'org:open',
        'child:open:v2'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('keeps the plugin loaded and logs when the setup fails, until its key changes', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      let attempts = 0
      const plugins = {
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided(['org'], () =>
            Effect.suspend(() => {
              attempts += 1
              return Effect.fail('no hires')
            })
          )
        ),
        org: provider('org', [], 'v1'),
        other: plugin(manifest('other'), () => Effect.void)
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('overview')
      yield* registry.load('org')
      yield* registry.load('other')
      const attemptsBeforeTheKeyChanges = attempts

      yield* registry.load('org')

      const overview = (yield* registry.list()).find((info) => info.name === 'overview')
      assert.deepStrictEqual(overview?.status, { _tag: 'Loaded' })
      assert.include(messages, 'A setup whose services are provided failed')
      assert.deepInclude(
        messages.find(
          (message): boolean =>
            Predicate.hasProperty(message, 'cause') && Predicate.hasProperty(message, 'keys')
        ),
        { plugin: 'overview', keys: ['org'] }
      )
      assert.strictEqual(attemptsBeforeTheKeyChanges, 1)
      assert.strictEqual(attempts, 2)
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('fails a setup that does not finish within the setup time limit', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided(['org'], () => Effect.never)
        ),
        org: provider('org', [], 'v1')
      })
      yield* registry.load('overview')

      const loading = yield* Effect.forkChild(registry.load('org'))
      yield* TestClock.adjust(PLUGIN_SETUP_TIME_LIMIT)
      yield* Fiber.join(loading)

      assert.strictEqual(yield* statusOf(registry, 'overview'), 'Loaded')
      assert.strictEqual(yield* statusOf(registry, 'org'), 'Loaded')
      assert.include(messages, 'A setup whose services are provided failed')
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('refuses a call from a fiber that runs after the setup ended', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const gate = yield* Deferred.make<void>()
      const outcome = yield* Deferred.make<string>()
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          probeLater(gate, outcome, ctx.whenProvided(['org'], child('late', log)))
        ),
        org: provider('org', log, 'v1')
      })
      yield* registry.load('overview')

      yield* Deferred.succeed(gate, undefined)
      const result = yield* Deferred.await(outcome)
      yield* registry.load('org')

      assert.strictEqual(result, 'WhenProvidedRefusedError')
      assert.deepStrictEqual(log, ['org:open'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'refuses a call from a fiber an earlier setup forked while a later child setup runs',
    () =>
      Effect.gen(function* () {
        const childRunning = yield* Deferred.make<void>()
        const outcome = yield* Deferred.make<string>()
        const registry = yield* makeRegistry({
          overview: plugin(manifest('overview'), (ctx) =>
            Effect.gen(function* () {
              yield* probeLater(
                childRunning,
                outcome,
                ctx.whenProvided(['meta'], () => Effect.void)
              )
              yield* ctx.whenProvided(['org'], () =>
                Deferred.succeed(childRunning, undefined).pipe(
                  Effect.andThen(Deferred.await(outcome))
                )
              )
            })
          ),
          org: provider('org', [], 'v1')
        })
        yield* registry.load('overview')

        yield* registry.load('org')

        assert.strictEqual(yield* Deferred.await(outcome), 'WhenProvidedRefusedError')
      }).pipe(Effect.scoped)
  )

  it.effect('runs the setup an adapter plugin registers', () =>
    Effect.gen(function* () {
      const ran: Array<unknown> = []
      const registry = yield* makeRegistry({
        org: plugin(manifest('org'), (ctx) => ctx.provide('org', 'chart')),
        adapter: plugin(adapterManifest('adapter'), (ctx) =>
          ctx.whenProvided(['org'], ({ org }) => Effect.sync(() => void ran.push(org)))
        )
      })
      yield* registry.load('org')

      yield* registry.load('adapter')

      assert.deepStrictEqual(ran, ['chart'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'closes the child, without the closed-setup log, when the plugin itself unloads',
    () => {
      const messages: Array<unknown> = []
      return Effect.gen(function* () {
        const log: Array<string> = []
        const registry = yield* makeRegistry({
          overview: watchingOrg(log),
          org: provider('org', log, 'v1')
        })
        yield* registry.load('overview')
        yield* registry.load('org')

        yield* registry.unload('overview')

        assert.deepStrictEqual(log.slice(3), ['child:close', 'overview:close'])
        assert.notInclude(messages, closedSetupLog)
      }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
    }
  )

  it.effect(
    'opens a plugin waiting on a key the child provides, and closes it before the child',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const registry = yield* makeRegistry({
          overview: plugin(
            manifest('overview'),
            recording('overview', log, (ctx) =>
              ctx.whenProvided(['org'], child('child', log, ctx.provide('hires', 'h')))
            )
          ),
          consumer: plugin(manifest('consumer', { inject: ['hires'] }), recording('consumer', log)),
          org: provider('org', log, 'v1')
        })
        yield* registry.load('overview')
        yield* registry.load('consumer')
        const consumerBeforeTheProvider = yield* statusOf(registry, 'consumer')
        yield* registry.load('org')
        const consumerWithTheProvider = yield* statusOf(registry, 'consumer')

        yield* registry.unload('org')

        assert.strictEqual(consumerBeforeTheProvider, 'Waiting')
        assert.strictEqual(consumerWithTheProvider, 'Loaded')
        assert.deepStrictEqual(log.slice(4), ['consumer:close', 'child:close', 'org:close'])
        assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Waiting')
      }).pipe(Effect.scoped)
  )

  it.effect('closes a nested child and its dependants before the outer child', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        overview: plugin(
          manifest('overview'),
          recording('overview', log, (ctx) =>
            ctx.whenProvided(
              ['org'],
              child(
                'outer',
                log,
                ctx.whenProvided(['meta'], child('inner', log, ctx.provide('hires', 'h')))
              )
            )
          )
        ),
        consumer: plugin(manifest('consumer', { inject: ['hires'] }), recording('consumer', log)),
        org: provider('org', log, 'o'),
        meta: provider('meta', log, 'm')
      })
      yield* registry.load('overview')
      yield* registry.load('consumer')
      yield* registry.load('meta')
      yield* registry.load('org')
      const opened = [...log]

      yield* registry.unload('org')

      assert.deepStrictEqual(opened, [
        'overview:open',
        'meta:open',
        'org:open',
        'outer:open:o',
        'inner:open:m',
        'consumer:open'
      ])
      assert.deepStrictEqual(log.slice(opened.length), [
        'consumer:close',
        'inner:close',
        'outer:close',
        'org:close'
      ])
      assert.strictEqual(yield* statusOf(registry, 'consumer'), 'Waiting')
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a child that provides a key its own plugin already provides', () =>
    Effect.gen(function* () {
      const refusals: Array<string> = []
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          Effect.gen(function* () {
            yield* ctx.provide('hires', 'top')
            yield* ctx.whenProvided(['org'], () =>
              Effect.flip(ctx.provide('hires', 'child')).pipe(
                Effect.flatMap((error) =>
                  Effect.sync(() => {
                    refusals.push(error._tag)
                  })
                )
              )
            )
          })
        ),
        org: provider('org', [], 'v1')
      })
      yield* registry.load('overview')

      yield* registry.load('org')

      assert.deepStrictEqual(refusals, ['ServiceKeyTakenError'])
      assert.deepStrictEqual(yield* registry.inject('hires'), Option.some('top'))
    }).pipe(Effect.scoped)
  )

  it.effect('never runs the setup of a plugin whose own setup fails after registering it', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided(['org'], child('child', log)).pipe(Effect.andThen(Effect.fail('broken')))
        ),
        org: provider('org', log, 'v1')
      })
      yield* registry.load('org')

      const overview = yield* registry.load('overview')

      assert.strictEqual(overview.status._tag, 'Failed')
      assert.deepStrictEqual(log, ['org:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('closes a plugin that injects and watches the same key once', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        overview: watchingOrg(log, { inject: ['org'] }),
        org: provider('org', log, 'v1')
      })
      yield* registry.load('org')
      yield* registry.load('overview')

      yield* registry.unload('org')

      assert.deepStrictEqual(log, [
        'org:open',
        'overview:open',
        'child:open:v1',
        'child:close',
        'overview:close',
        'org:close'
      ])
      assert.notInclude(messages, closedSetupLog)
      assert.strictEqual(yield* statusOf(registry, 'overview'), 'Waiting')
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('runs a failed setup again only once every key is provided again', () =>
    Effect.gen(function* () {
      let attempts = 0
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided(['org', 'meta'], () =>
            Effect.suspend(() => {
              attempts += 1
              return Effect.fail('no hires')
            })
          )
        ),
        org: provider('org', [], 'o'),
        meta: provider('meta', [], 'm')
      })
      yield* registry.load('overview')
      yield* registry.load('org')
      yield* registry.load('meta')
      const afterTheFirstRun = attempts

      yield* registry.unload('org')
      const whileOrgIsAbsent = attempts
      yield* registry.load('org')
      const afterOrgReturns = attempts
      yield* registry.unload('meta')
      yield* registry.unload('org')
      yield* registry.load('org')
      const whileMetaIsAbsent = attempts
      yield* registry.load('meta')

      assert.deepStrictEqual(
        [afterTheFirstRun, whileOrgIsAbsent, afterOrgReturns, whileMetaIsAbsent, attempts],
        [1, 1, 2, 2, 3]
      )
    }).pipe(Effect.scoped)
  )

  it.effect('runs the setup again against the version a failed reload rolls back to', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins = { overview: watchingOrg(log), org: provider('org', log, 'v1') }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('overview')
      yield* registry.load('org')

      plugins.org = plugin(manifest('org'), () => Effect.fail('broken'))
      yield* registry.load('org')

      assert.deepStrictEqual(log.slice(3), [
        'child:close',
        'org:close',
        'org:open',
        'child:open:v1'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('runs the setup against a provider that needs a restart but still runs', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const totals: Record<string, number> = {}
      const registry = yield* makeRegistry(
        { overview: watchingOrg(log), org: provider('org', log, 'v1') },
        { memory: memoryGuard(100, totals) }
      )
      yield* registry.load('org')
      totals.org = 100
      const reloaded = yield* registry.load('org')

      yield* registry.load('overview')

      assert.strictEqual(reloaded.status._tag, 'RestartRequired')
      assert.deepStrictEqual(log, ['org:open', 'overview:open', 'child:open:v1'])
    }).pipe(Effect.scoped)
  )

  it.effect('closes a sibling child that watches a key another child provides first', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          Effect.gen(function* () {
            yield* ctx.whenProvided(
              ['org'],
              child('provider-child', log, ctx.provide('hires', 'h'))
            )
            yield* ctx.whenProvided(['hires'], child('reader-child', log))
          })
        ),
        org: provider('org', log, 'o')
      })
      yield* registry.load('overview')
      yield* registry.load('org')
      const opened = [...log]

      yield* registry.unload('org')

      assert.deepStrictEqual(opened, ['org:open', 'provider-child:open:o', 'reader-child:open:h'])
      assert.deepStrictEqual(log.slice(opened.length), [
        'reader-child:close',
        'provider-child:close',
        'org:close'
      ])
    }).pipe(Effect.scoped)
  )

  it.effect('refuses a top-level fiber that provides a key a running child provides', () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const outcome = yield* Deferred.make<string>()
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) =>
          Effect.gen(function* () {
            yield* probeLater(gate, outcome, ctx.provide('hires', 'stray'))
            yield* ctx.whenProvided(['org'], () => ctx.provide('hires', 'child'))
          })
        ),
        org: provider('org', [], 'v1')
      })
      yield* registry.load('overview')
      yield* registry.load('org')

      yield* Deferred.succeed(gate, undefined)

      assert.strictEqual(yield* Deferred.await(outcome), 'ServiceKeyTakenError')
      assert.deepStrictEqual(yield* registry.inject('hires'), Option.some('child'))
    }).pipe(Effect.scoped)
  )

  it.effect('logs a refused call with its reason', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const captured: Array<PluginServices> = []
      const registry = yield* makeRegistry({
        overview: plugin(manifest('overview'), (ctx) => Effect.sync(() => void captured.push(ctx)))
      })
      yield* registry.load('overview')

      const refusal = yield* Effect.flip(
        Effect.scoped(captured[0]?.whenProvided(['org'], () => Effect.void) ?? Effect.die('no ctx'))
      )

      assert.strictEqual(refusal._tag, 'WhenProvidedRefusedError')
      assert.include(messages, 'A plugin called whenProvided outside its setup')
      assert.deepInclude(messages, { plugin: 'overview', reason: 'no-setup' })
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it('rejects an empty key list at compile time', () => {
    const register = (ctx: PluginServices) =>
      // @ts-expect-error whenProvided needs at least one key
      ctx.whenProvided([], () => Effect.void)
    assert.isFunction(register)
  })
})

describe('importers of a reloading plugin', () => {
  const importedBy = (
    loaded: LoadedPlugin<PluginServices>,
    importers: ReadonlyArray<string>
  ): LoadedPlugin<PluginServices> => ({ ...loaded, importers })

  it.effect(
    'closes the importers before the exporter and opens them after it, in import order',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = []
        const plugins: Record<string, LoadedPlugin<PluginServices>> = {
          a: plugin(manifest('a'), recording('a', log)),
          b: plugin(manifest('b'), recording('b', log)),
          c: plugin(manifest('c'), recording('c', log))
        }
        const registry = yield* makeRegistry(plugins)
        for (const name of ['a', 'b', 'c']) yield* registry.load(name)
        log.length = 0
        plugins.a = importedBy(plugin(manifest('a'), recording('a', log)), ['b', 'c'])

        yield* registry.load('a')

        assert.deepStrictEqual(log, ['c:close', 'b:close', 'a:close', 'a:open', 'b:open', 'c:open'])
      }).pipe(Effect.scoped)
  )

  it.effect('closes no other plugin when the load reports no importers', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins: Record<string, LoadedPlugin<PluginServices>> = {
        a: plugin(manifest('a'), recording('a', log)),
        b: plugin(manifest('b'), recording('b', log))
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('a')
      yield* registry.load('b')
      log.length = 0

      yield* registry.load('a')

      assert.deepStrictEqual(log, ['a:close', 'a:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('loads a waiting importer again, so it opens with its new setup', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins: Record<string, LoadedPlugin<PluginServices>> = {
        a: plugin(manifest('a'), recording('a', log)),
        b: plugin(manifest('b', { inject: ['db'] }), recording('b-old', log)),
        provider: plugin(
          manifest('provider'),
          recording('provider', log, (ctx) => ctx.provide('db', 'connection'))
        )
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('a')
      yield* registry.load('b')
      plugins.b = plugin(manifest('b', { inject: ['db'] }), recording('b-new', log))
      plugins.a = importedBy(plugin(manifest('a'), recording('a', log)), ['b'])
      yield* registry.load('a')
      log.length = 0

      yield* registry.load('provider')

      assert.deepStrictEqual(log, ['provider:open', 'b-new:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('reopens the previous version of an importer whose load fails', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins: Record<string, LoadedPlugin<PluginServices>> = {
        a: plugin(manifest('a'), recording('a', log)),
        b: plugin(manifest('b'), recording('b', log))
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('a')
      yield* registry.load('b')
      log.length = 0
      plugins.b = {
        manifest: manifest('b'),
        resolveSetup: Effect.fail(new PluginLoadError({ message: 'Cannot import "host.ts"' })),
        importers: []
      }
      plugins.a = importedBy(plugin(manifest('a'), recording('a', log)), ['b'])

      yield* registry.load('a')
      const importer = (yield* registry.list()).find((info) => info.name === 'b')

      assert.deepStrictEqual(log, ['b:close', 'a:close', 'a:open', 'b:open'])
      assert.deepStrictEqual(importer?.status, {
        _tag: 'Loaded',
        reloadError: 'Cannot import "host.ts"'
      })
    }).pipe(Effect.scoped)
  )

  it.effect('loads the importers again when the new version of the exporter fails to open', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins: Record<string, LoadedPlugin<PluginServices>> = {
        a: plugin(manifest('a'), recording('a', log)),
        b: plugin(manifest('b'), recording('b', log))
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('a')
      yield* registry.load('b')
      log.length = 0
      plugins.a = importedBy(
        plugin(manifest('a'), () => Effect.fail(new PluginLoadError({ message: 'setup failed' }))),
        ['b']
      )

      yield* registry.load('a')

      assert.deepStrictEqual(log, ['b:close', 'a:close', 'a:open', 'b:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('leaves an unloaded importer unloaded', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const plugins: Record<string, LoadedPlugin<PluginServices>> = {
        a: plugin(manifest('a'), recording('a', log)),
        b: plugin(manifest('b'), recording('b', log))
      }
      const registry = yield* makeRegistry(plugins)
      yield* registry.load('a')
      yield* registry.load('b')
      yield* registry.unload('b')
      log.length = 0
      plugins.a = importedBy(plugin(manifest('a'), recording('a', log)), ['b'])

      yield* registry.load('a')
      const importer = (yield* registry.list()).find((info) => info.name === 'b')

      assert.deepStrictEqual(log, ['a:close', 'a:open'])
      assert.strictEqual(importer?.status._tag, 'Unloaded')
    }).pipe(Effect.scoped)
  )
})

describe('typed service keys', () => {
  interface Counter {
    readonly count: number
  }

  const CounterService = ServiceKey.make(
    'counter',
    (value: unknown): value is Counter =>
      Predicate.hasProperty(value, 'count') && typeof value.count === 'number'
  )

  const counter: Counter = { count: 3 }
  const notACounter = { count: 'three' }
  const rejectedLog = 'A provided service failed its key check'

  const providing = (log: Array<string>, value: unknown) =>
    plugin(
      manifest('provider'),
      recording('provider', log, (ctx) => ctx.provide('counter', value))
    )

  const rejectionOf = (messages: ReadonlyArray<unknown>) =>
    messages.find(
      (message): boolean =>
        Predicate.hasProperty(message, 'key') && Predicate.hasProperty(message, 'provider')
    )

  it.effect('injects a provided value that passes the key check', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ provider: providing([], counter) })
      yield* registry.load('provider')

      assert.deepStrictEqual(yield* registry.inject(CounterService), Option.some(counter))
    }).pipe(Effect.scoped)
  )

  it.effect(
    'injects none and warns with the key and provider when the value fails the check',
    () => {
      const messages: Array<unknown> = []
      return Effect.gen(function* () {
        const registry = yield* makeRegistry({ provider: providing([], notACounter) })
        yield* registry.load('provider')

        const read = yield* registry.inject(CounterService)

        assert.deepStrictEqual(read, Option.none())
        assert.include(messages, rejectedLog)
        assert.deepInclude(rejectionOf(messages), { key: 'counter', provider: 'provider' })
      }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
    }
  )

  it.effect('injects the value of a failing check through a string key', () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry({ provider: providing([], notACounter) })
      yield* registry.load('provider')

      assert.deepStrictEqual(yield* registry.inject('counter'), Option.some(notACounter))
    }).pipe(Effect.scoped)
  )

  it.effect('injects none when the key check throws', () =>
    Effect.gen(function* () {
      const Throwing = ServiceKey.make('counter', (value: unknown): value is Counter => {
        throw new Error(`cannot check ${String(value)}`)
      })
      const registry = yield* makeRegistry({ provider: providing([], counter) })
      yield* registry.load('provider')

      assert.deepStrictEqual(yield* registry.inject(Throwing), Option.none())
    }).pipe(Effect.scoped)
  )

  it.effect('uses none without running the callback when the value fails the check', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const registry = yield* makeRegistry({ provider: providing([], notACounter) })
      yield* registry.load('provider')
      let calls = 0

      const used = yield* registry.use(CounterService, () =>
        Effect.sync(() => {
          calls += 1
        })
      )

      assert.deepStrictEqual(used, Option.none())
      assert.strictEqual(calls, 0)
      assert.deepInclude(rejectionOf(messages), { key: 'counter', provider: 'provider' })
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('closes the provider of a rejected use without waiting for a lease', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({ provider: providing(log, notACounter) })
      yield* registry.load('provider')
      yield* registry.use(CounterService, () => Effect.void)

      const unloaded = yield* registry.unload('provider')

      assert.strictEqual(unloaded.status._tag, 'Unloaded')
      assert.deepStrictEqual(log, ['provider:open', 'provider:close'])
      assert.notInclude(messages, "Waiting for calls that use the plugin's services")
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('does not run a watcher setup and warns with its plugin when the value fails', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        provider: providing(log, notACounter),
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided([CounterService], () => Effect.sync(() => void log.push('child:open')))
        )
      })
      yield* registry.load('overview')

      yield* registry.load('provider')

      assert.deepStrictEqual(log, ['provider:open'])
      assert.deepInclude(rejectionOf(messages), {
        key: 'counter',
        provider: 'provider',
        plugin: 'overview'
      })
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('warns once about a rejected watcher while later loads settle', () => {
    const messages: Array<unknown> = []
    return Effect.gen(function* () {
      const registry = yield* makeRegistry({
        provider: providing([], notACounter),
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided([CounterService], () => Effect.void)
        ),
        bystander: plugin(manifest('bystander'), () => Effect.void)
      })
      yield* registry.load('overview')
      yield* registry.load('provider')

      yield* registry.load('bystander')

      assert.strictEqual(messages.filter((message) => message === rejectedLog).length, 1)
    }).pipe(Effect.scoped, Effect.provide(capturingLogs(messages)))
  })

  it.effect('closes a running typed watcher before its provider closes', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const registry = yield* makeRegistry({
        provider: providing(log, counter),
        overview: plugin(manifest('overview'), (ctx) =>
          ctx.whenProvided([CounterService], ({ counter: provided }) =>
            Effect.gen(function* () {
              log.push(`child:open:${provided.count}`)
              yield* Effect.addFinalizer(() => Effect.sync(() => void log.push('child:close')))
            })
          )
        )
      })
      yield* registry.load('overview')
      yield* registry.load('provider')

      yield* registry.unload('provider')

      assert.deepStrictEqual(log, [
        'provider:open',
        'child:open:3',
        'child:close',
        'provider:close'
      ])
    }).pipe(Effect.scoped)
  )
})

describe('hooks between plugins', () => {
  const DeployHook = HookKey.make<string, string>('deployer.deploy')
  type Deploy = (target: string) => Effect.Effect<string>
  const DeployService = ServiceKey.make('deploy', (value): value is Deploy =>
    Predicate.isFunction(value)
  )

  it.effect('stops an operation of another plugin until the intercepting plugin unloads', () =>
    Effect.gen(function* () {
      const deployed: Array<string> = []
      const registry = yield* makeRegistry({
        deployer: plugin(manifest('deployer'), (ctx) =>
          ctx.provide(DeployService, (target) =>
            ctx.runHook(
              DeployHook,
              target,
              Effect.sync(() => {
                deployed.push(target)
                return `deployed ${target}`
              })
            )
          )
        ),
        policy: plugin(manifest('policy'), (ctx) =>
          ctx.intercept(DeployHook, (target, next) =>
            target === 'production' ? Effect.succeed('blocked by policy') : next
          )
        )
      })
      yield* registry.load('deployer')
      yield* registry.load('policy')
      const deploy = (target: string) => registry.use(DeployService, (run) => run(target))

      const blocked = yield* deploy('production')
      const allowed = yield* deploy('staging')
      yield* registry.unload('policy')
      const afterUnload = yield* deploy('production')

      assert.deepStrictEqual([blocked, allowed, afterUnload].map(Option.getOrThrow), [
        'blocked by policy',
        'deployed staging',
        'deployed production'
      ])
      assert.deepStrictEqual(deployed, ['staging', 'production'])
    }).pipe(Effect.scoped)
  )
})
