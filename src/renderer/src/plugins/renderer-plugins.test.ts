import { assert, describe, it } from '@effect/vitest'
import { type PluginApi, PluginStatusChanged } from '@shared/ipc/contract'
import { PLUGIN_API_VERSION, type PluginInfo, type PluginStatus } from '@shared/plugin/manifest'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Effect, Ref } from 'effect'
import { type FolderBundles, followHostPlugins, makeRendererPlugins } from './renderer-plugins'

const manifest = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  renderer: 'renderer.tsx',
  ...extra
})

const noFolders = (): FolderBundles =>
  Ref.makeUnsafe<ReadonlyMap<string, RendererBundle>>(new Map())

const recordingEntry = (name: string, log: Array<string>) => () =>
  Promise.resolve({
    default: () =>
      Effect.gen(function* () {
        log.push(`${name}:open`)
        yield* Effect.addFinalizer(() => Effect.sync(() => void log.push(`${name}:close`)))
      })
  })

describe('renderer plugins', () => {
  it.effect('opens a renderer entry on load and closes its scope on unload', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar') },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )

      const loaded = yield* plugins.load('sidebar')
      const unloaded = yield* plugins.unload('sidebar')

      assert.deepStrictEqual(loaded.status, { _tag: 'Loaded' })
      assert.deepStrictEqual(unloaded.status, { _tag: 'Unloaded' })
      assert.deepStrictEqual(log, ['sidebar:open', 'sidebar:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('reopens the entry when a loaded plugin loads again', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar') },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )

      yield* plugins.load('sidebar')
      yield* plugins.load('sidebar')

      assert.deepStrictEqual(log, ['sidebar:open', 'sidebar:close', 'sidebar:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('loads a plugin that has no renderer entry without importing anything', () =>
    Effect.gen(function* () {
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: {
            hostonly: {
              name: 'hostonly',
              api: PLUGIN_API_VERSION,
              category: 'feature',
              host: 'host.ts'
            }
          },
          entries: {}
        },
        folders
      )

      const loaded = yield* plugins.load('hostonly')

      assert.deepStrictEqual(loaded.status, { _tag: 'Loaded' })
    }).pipe(Effect.scoped)
  )

  it.effect('reports Failed for a plugin built for another API version', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar', { api: '2.0.0' }) },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )

      const loaded = yield* plugins.load('sidebar')

      assert.strictEqual(loaded.status._tag, 'Failed')
      assert.deepStrictEqual(log, [])
    }).pipe(Effect.scoped)
  )

  it.effect('reports Failed when the manifest is invalid or the entry was not bundled', () =>
    Effect.gen(function* () {
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { broken: { name: 'Broken Name' }, missing: manifest('missing') },
          entries: {}
        },
        folders
      )

      const broken = yield* plugins.load('broken')
      const missing = yield* plugins.load('missing')

      assert.strictEqual(broken.status._tag, 'Failed')
      assert.deepStrictEqual(missing.status, {
        _tag: 'Failed',
        message: 'Plugin "missing" declares a renderer entry but none was bundled'
      })
    }).pipe(Effect.scoped)
  )
})

const hostInfo = (
  name: string,
  status: PluginStatus,
  origin: PluginInfo['origin'] = 'default'
): PluginInfo => ({
  name,
  category: 'feature',
  origin,
  root: `plugins/${name}`,
  status,
  memoryBytes: 0,
  provides: []
})

const fakeHost = () => {
  const statuses = new Map<string, PluginStatus>()
  const overrides = new Set<string>()
  const bundles = new Map<string, RendererBundle>()
  const listeners = new Set<(event: PluginStatusChanged) => void>()
  let listFails = false
  const unreadableBundles = new Set<string>()
  const host: Pick<PluginApi, 'list' | 'onStatusChanged' | 'readRendererBundle'> = {
    list: () => {
      if (listFails) {
        listFails = false
        return Promise.reject(new Error('host not connected'))
      }
      return Promise.resolve(
        [...statuses].map(([name, status]) =>
          hostInfo(name, status, overrides.has(name) ? 'override' : 'default')
        )
      )
    },
    onStatusChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    readRendererBundle: (name) =>
      unreadableBundles.has(name)
        ? Promise.reject(new Error('host not connected'))
        : Promise.resolve(bundles.get(name) ?? null)
  }
  const report = (
    name: string,
    tag: PluginStatus['_tag'] & ('Loaded' | 'Unloaded' | 'Loading')
  ) => {
    statuses.set(name, { _tag: tag })
    for (const listener of listeners) listener(PluginStatusChanged.make({ name }))
  }
  const serveFolder = (bundle: RendererBundle) => {
    overrides.add(bundle.manifest.name)
    bundles.set(bundle.manifest.name, bundle)
    statuses.set(bundle.manifest.name, { _tag: 'Loaded' })
  }
  const failNextList = () => {
    listFails = true
  }
  const failBundleReads = (name: string) => {
    unreadableBundles.add(name)
  }
  return { host, report, serveFolder, failNextList, failBundleReads }
}

const awaitStatus = (plugins: PluginRegistry, name: string, tag: PluginStatus['_tag']) =>
  plugins.list().pipe(
    Effect.map((all) => all.find((plugin) => plugin.name === name)?.status._tag),
    Effect.tap(() => Effect.yieldNow),
    Effect.repeat({ until: (status) => status === tag })
  )

describe('followHostPlugins', () => {
  it.effect('closes a renderer entry when the Host reports its plugin Unloaded', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar') },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )
      yield* plugins.load('sidebar')
      const { host, report } = fakeHost()
      yield* followHostPlugins(plugins, host, folders)

      report('sidebar', 'Unloaded')
      yield* awaitStatus(plugins, 'sidebar', 'Unloaded')

      assert.deepStrictEqual(log, ['sidebar:open', 'sidebar:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('opens an unloaded renderer entry when the Host reports its plugin Loaded', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar', { load: 'manual' }) },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )
      yield* plugins.start()
      const { host, report } = fakeHost()
      yield* followHostPlugins(plugins, host, folders)

      report('sidebar', 'Loaded')
      yield* awaitStatus(plugins, 'sidebar', 'Loaded')

      assert.deepStrictEqual(log, ['sidebar:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('closes a renderer entry the Host already unloaded before following began', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar') },
          entries: { sidebar: recordingEntry('sidebar', log) }
        },
        folders
      )
      yield* plugins.load('sidebar')
      const { host, report } = fakeHost()
      report('sidebar', 'Unloaded')

      yield* followHostPlugins(plugins, host, folders)
      yield* awaitStatus(plugins, 'sidebar', 'Unloaded')

      assert.deepStrictEqual(log, ['sidebar:open', 'sidebar:close'])
    }).pipe(Effect.scoped)
  )

  it.effect('does not reopen a loaded renderer entry when the Host reloads its plugin', () =>
    Effect.gen(function* () {
      const log: Array<string> = []
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar'), marker: manifest('marker') },
          entries: { sidebar: recordingEntry('sidebar', log), marker: recordingEntry('marker', []) }
        },
        folders
      )
      yield* plugins.load('sidebar')
      const { host, report } = fakeHost()
      yield* followHostPlugins(plugins, host, folders)

      report('sidebar', 'Loaded')
      report('marker', 'Loaded')
      yield* awaitStatus(plugins, 'marker', 'Loaded')

      assert.deepStrictEqual(log, ['sidebar:open'])
    }).pipe(Effect.scoped)
  )

  it.effect('keeps following after the Host plugin list cannot be read', () =>
    Effect.gen(function* () {
      const folders = noFolders()
      const plugins = yield* makeRendererPlugins(
        {
          manifests: { sidebar: manifest('sidebar') },
          entries: { sidebar: recordingEntry('sidebar', []) }
        },
        folders
      )
      yield* plugins.load('sidebar')
      const { host, report, failNextList } = fakeHost()
      yield* followHostPlugins(plugins, host, folders)

      failNextList()
      report('sidebar', 'Unloaded')
      yield* Effect.yieldNow
      report('sidebar', 'Unloaded')
      const status = yield* awaitStatus(plugins, 'sidebar', 'Unloaded')

      assert.strictEqual(status, 'Unloaded')
    }).pipe(Effect.scoped)
  )
})

declare global {
  var folderPluginLog: Array<string> | undefined
}

const folderBundle = (name: string, revision: number): RendererBundle => ({
  revision,
  manifest: { name, api: PLUGIN_API_VERSION, category: 'feature', renderer: 'renderer.tsx' },
  imports: ['effect'],
  code: `
    const { Effect } = require('effect')
    const log = (entry) => globalThis.folderPluginLog.push(entry)
    module.exports.default = () => Effect.gen(function* () {
      log('${name}:open:${revision}')
      yield* Effect.addFinalizer(() => Effect.sync(() => log('${name}:close:${revision}')))
    })
  `
})

const followFolders = (
  sources: Parameters<typeof makeRendererPlugins>[0] = { manifests: {}, entries: {} }
) =>
  Effect.gen(function* () {
    const log: Array<string> = []
    globalThis.folderPluginLog = log
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        globalThis.folderPluginLog = undefined
      })
    )
    const folders: FolderBundles = yield* Ref.make<ReadonlyMap<string, RendererBundle>>(new Map())
    const plugins = yield* makeRendererPlugins(sources, folders)
    const fake = fakeHost()
    return { log, folders, plugins, ...fake }
  })

const awaitLog = (log: ReadonlyArray<string>, entry: string) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: () => log.includes(entry) }))

describe('followHostPlugins with folder plugins', () => {
  it.effect('opens a folder plugin the Host already has loaded when following starts', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder } = yield* followFolders()
      serveFolder(folderBundle('weather', 1))

      yield* followHostPlugins(plugins, host, folders)
      yield* awaitStatus(plugins, 'weather', 'Loaded')

      assert.deepStrictEqual(log, ['weather:open:1'])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'opens a folder plugin when another plugin in the same batch has an unreadable bundle',
    () =>
      Effect.gen(function* () {
        const { log, folders, plugins, host, serveFolder, failBundleReads } = yield* followFolders()
        serveFolder(folderBundle('broken', 1))
        serveFolder(folderBundle('weather', 1))
        failBundleReads('broken')

        yield* followHostPlugins(plugins, host, folders)
        yield* awaitStatus(plugins, 'weather', 'Loaded')

        assert.deepStrictEqual(log, ['weather:open:1'])
      }).pipe(Effect.scoped)
  )

  it.effect('opens a folder plugin the Host loads after following starts', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder, report } = yield* followFolders()
      yield* followHostPlugins(plugins, host, folders)

      serveFolder(folderBundle('weather', 1))
      report('weather', 'Loaded')
      yield* awaitStatus(plugins, 'weather', 'Loaded')

      assert.deepStrictEqual(log, ['weather:open:1'])
    }).pipe(Effect.scoped)
  )

  it.effect('reopens a folder plugin with the new bundle when its revision changes', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder, report } = yield* followFolders()
      serveFolder(folderBundle('weather', 1))
      yield* followHostPlugins(plugins, host, folders)
      yield* awaitLog(log, 'weather:open:1')

      serveFolder(folderBundle('weather', 2))
      report('weather', 'Loaded')
      yield* awaitLog(log, 'weather:open:2')

      assert.deepStrictEqual(log, ['weather:open:1', 'weather:close:1', 'weather:open:2'])
    }).pipe(Effect.scoped)
  )

  it.effect('keeps a folder plugin open when a status change brings the same revision', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder, report } = yield* followFolders({
        manifests: { marker: manifest('marker') },
        entries: { marker: recordingEntry('marker', []) }
      })
      serveFolder(folderBundle('weather', 1))
      yield* followHostPlugins(plugins, host, folders)
      yield* awaitLog(log, 'weather:open:1')

      report('weather', 'Loaded')
      report('marker', 'Loaded')
      yield* awaitStatus(plugins, 'marker', 'Loaded')

      assert.deepStrictEqual(log, ['weather:open:1'])
    }).pipe(Effect.scoped)
  )

  it.effect('closes a folder plugin when the Host reports it Unloaded', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder, report } = yield* followFolders()
      serveFolder(folderBundle('weather', 1))
      yield* followHostPlugins(plugins, host, folders)
      yield* awaitLog(log, 'weather:open:1')

      report('weather', 'Unloaded')
      yield* awaitLog(log, 'weather:close:1')

      assert.isFalse((yield* Ref.get(folders)).has('weather'))
    }).pipe(Effect.scoped)
  )

  it.effect('does not open a folder plugin while the Host lists it Loading', () =>
    Effect.gen(function* () {
      const { log, folders, plugins, host, serveFolder, report } = yield* followFolders({
        manifests: { marker: manifest('marker', { load: 'manual' }) },
        entries: { marker: recordingEntry('marker', []) }
      })
      yield* plugins.start()
      serveFolder(folderBundle('weather', 1))
      report('weather', 'Loading')
      yield* followHostPlugins(plugins, host, folders)

      report('marker', 'Loaded')
      yield* awaitStatus(plugins, 'marker', 'Loaded')

      assert.deepStrictEqual(log, [])
    }).pipe(Effect.scoped)
  )

  it.effect(
    'runs the bundled renderer entry of a shipped plugin the Host loads from a folder',
    () =>
      Effect.gen(function* () {
        const bundledLog: Array<string> = []
        const { log, folders, plugins, host, serveFolder } = yield* followFolders({
          manifests: { sidebar: manifest('sidebar', { load: 'manual' }) },
          entries: { sidebar: recordingEntry('sidebar', bundledLog) }
        })
        yield* plugins.start()
        serveFolder(folderBundle('sidebar', 1))

        yield* followHostPlugins(plugins, host, folders)
        yield* awaitStatus(plugins, 'sidebar', 'Loaded')

        assert.deepStrictEqual(
          { bundled: bundledLog, folder: log },
          {
            bundled: ['sidebar:open'],
            folder: []
          }
        )
      }).pipe(Effect.scoped)
  )
})
