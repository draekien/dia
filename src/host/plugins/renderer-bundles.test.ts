import { NodeFileSystem, NodePath } from '@effect/platform-node'
import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { Effect, Exit, FileSystem, Layer, Option, Path } from 'effect'
import { makeRendererBundlesLive, RendererBundles } from './renderer-bundles'

const platform = Layer.merge(NodeFileSystem.layer, NodePath.layer)

const manifestOf = (name: string, extra: Partial<PluginManifest> = {}): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  renderer: 'renderer.tsx',
  ...extra
})

const writeFiles = (directory: string, files: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    for (const [file, contents] of Object.entries(files)) {
      const target = path.join(directory, file)
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      yield* fs.writeFileString(target, contents)
    }
  })

const SHIPPED_LAYOUT = {
  'dia-layout/plugin.json': JSON.stringify(manifestOf('dia-layout', { exports: ['slots.ts'] }))
}

/**
 * Runs `body` with a `RendererBundles` over a shipped-plugins root holding `dia-layout`, and the
 * path of an empty folder for folder plugins.
 */
const withBundles = <A, E>(
  body: (
    folders: string
  ) => Effect.Effect<A, E, RendererBundles | FileSystem.FileSystem | Path.Path>
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const shipped = yield* fs.makeTempDirectoryScoped()
    const folders = yield* fs.makeTempDirectoryScoped()
    yield* writeFiles(shipped, SHIPPED_LAYOUT)
    return yield* body(folders).pipe(
      Effect.provide(Layer.provide(makeRendererBundlesLive(shipped), platform))
    )
  }).pipe(Effect.scoped, Effect.provide(platform))

const loadFolder = (folders: string, name: string, files: Record<string, string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const bundles = yield* RendererBundles
    const root = path.join(folders, name)
    yield* writeFiles(root, files)
    return yield* bundles.within(root, manifestOf(name), Effect.void).pipe(Effect.exit)
  })

const keptBundle = (name: string) =>
  RendererBundles.use((bundles) => bundles.read(name)).pipe(Effect.map(Option.getOrUndefined))

const WEATHER = {
  'renderer.tsx': `
    import type { PluginSetup, PluginServices } from '@dia/plugin'
    import { addEntry } from '@dia/renderer-plugin'
    import { PagesSlot } from '@dia-plugin/dia-layout/slots'
    import { SunIcon } from 'lucide-react'
    import { Panel } from './panel'
    const setup: PluginSetup<PluginServices> = (ctx) =>
      addEntry(ctx, PagesSlot, { id: 'weather', label: 'Weather', icon: SunIcon, order: 100, component: Panel })
    export default setup
  `,
  'panel.tsx': `
    import './panel.css'
    export const Panel = () => <p>sunny with a chance of plugins</p>
  `,
  'panel.css': '.forecast { color: orange }'
}

describe('RendererBundles.within', () => {
  it.effect('records the shared modules the renderer entry imports', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        yield* loadFolder(folders, 'weather', WEATHER)

        const bundle = yield* keptBundle('weather')

        assert.deepStrictEqual([...(bundle?.imports ?? [])].sort(), [
          '@dia-plugin/dia-layout/slots',
          '@dia/renderer-plugin',
          'lucide-react',
          'react/jsx-runtime'
        ])
      })
    )
  )

  it.effect('bundles the files the renderer entry imports from its folder', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        yield* loadFolder(folders, 'weather', WEATHER)

        const bundle = yield* keptBundle('weather')

        assert.include(bundle?.code, 'sunny with a chance of plugins')
      })
    )
  )

  it.effect('keeps the CSS the bundled files import', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        yield* loadFolder(folders, 'weather', WEATHER)

        const bundle = yield* keptBundle('weather')

        assert.include(bundle?.css, 'color: orange')
      })
    )
  )

  it.effect('accepts an export a shipped plugin lists', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const exit = yield* loadFolder(folders, 'weather', {
          'renderer.tsx': `import { Slot } from '@dia-plugin/dia-layout/slots'\nexport default () => Slot`
        })

        const bundle = yield* keptBundle('weather')

        assert.deepStrictEqual(
          { succeeded: Exit.isSuccess(exit), imports: bundle?.imports },
          { succeeded: true, imports: ['@dia-plugin/dia-layout/slots'] }
        )
      })
    )
  )

  for (const [label, specifier] of [
    ['a package dia does not share', 'lodash'],
    ["dia's own source", '@shared/domain/project'],
    ['host values from @dia/plugin', '@dia/plugin'],
    ['a file a shipped plugin does not export', '@dia-plugin/dia-layout/host'],
    ['a file that does not exist', './missing'],
    ['a file outside the plugin folder', '../outside.css']
  ] as const) {
    it.effect(`fails the load naming the specifier when the entry imports ${label}`, () =>
      withBundles((folders) =>
        Effect.gen(function* () {
          const exit = yield* loadFolder(folders, 'weather', {
            'renderer.tsx': `import value from '${specifier}'\nexport default () => value`
          })

          assert.isTrue(Exit.isFailure(exit) && String(exit.cause).includes(specifier))
        })
      )
    )
  }

  it.effect('fails the load naming the file when the entry does not compile', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const exit = yield* loadFolder(folders, 'weather', {
          'renderer.tsx': 'export default () => <p>unclosed'
        })

        assert.isTrue(Exit.isFailure(exit) && String(exit.cause).includes('renderer.tsx'))
      })
    )
  )

  it.effect('keeps the previous bundle when the load around a new build fails', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const bundles = yield* RendererBundles
        yield* loadFolder(folders, 'weather', WEATHER)
        const before = yield* keptBundle('weather')

        yield* bundles
          .within(path.join(folders, 'weather'), manifestOf('weather'), Effect.fail('setup failed'))
          .pipe(Effect.exit)

        assert.deepStrictEqual(yield* keptBundle('weather'), before)
      })
    )
  )

  it.effect('gives each successful load a higher revision', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        yield* loadFolder(folders, 'weather', WEATHER)
        const first = yield* keptBundle('weather')
        yield* loadFolder(folders, 'weather', WEATHER)
        const second = yield* keptBundle('weather')

        assert.isTrue((second?.revision ?? 0) > (first?.revision ?? 0))
      })
    )
  )

  it.effect('removes the kept bundle when a load succeeds without a renderer entry', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const bundles = yield* RendererBundles
        yield* loadFolder(folders, 'weather', WEATHER)

        yield* bundles.within(
          path.join(folders, 'weather'),
          manifestOf('weather', { renderer: undefined, host: 'host.ts' }),
          Effect.void
        )

        assert.isUndefined(yield* keptBundle('weather'))
      })
    )
  )

  it.effect('builds nothing for a plugin dia ships, even from an override folder', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const bundles = yield* RendererBundles
        const root = path.join(folders, 'dia-layout')
        yield* writeFiles(root, WEATHER)

        yield* bundles.within(root, manifestOf('dia-layout'), Effect.void)

        assert.isUndefined(yield* keptBundle('dia-layout'))
      })
    )
  )

  it.effect('gives two plugins different class names for the same CSS module class', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const cardModule = {
          'renderer.tsx': `import styles from './card.module.css'\nexport default () => styles.card`,
          'card.module.css': '.card { padding: 4px }'
        }
        yield* loadFolder(folders, 'weather', cardModule)
        yield* loadFolder(folders, 'tides', cardModule)

        const selectorIn = (css: string | undefined) => css?.match(/\.([\w-]+)\s*\{/)?.[1]
        const weather = selectorIn((yield* keptBundle('weather'))?.css)
        const tides = selectorIn((yield* keptBundle('tides'))?.css)

        assert.isTrue(weather !== undefined && tides !== undefined && weather !== tides)
      })
    )
  )

  it.effect('keeps both of two same-named CSS modules in different folders of one plugin', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        yield* loadFolder(folders, 'weather', {
          'renderer.tsx': `import a from './a/card.module.css'\nimport b from './b/card.module.css'\nexport default () => [a.card, b.card]`,
          'a/card.module.css': '.card { padding: 4px }',
          'b/card.module.css': '.card { margin: 8px }'
        })

        const css = (yield* keptBundle('weather'))?.css ?? ''

        assert.isTrue(css.includes('padding: 4px') && css.includes('margin: 8px'))
      })
    )
  )

  it.effect('accepts a file inside the plugin folder whose name starts with two dots', () =>
    withBundles((folders) =>
      Effect.gen(function* () {
        const exit = yield* loadFolder(folders, 'weather', {
          'renderer.tsx': `import value from './..helpers'\nexport default () => value`,
          '..helpers.ts': 'export default 1'
        })

        assert.isTrue(Exit.isSuccess(exit))
      })
    )
  )
})
