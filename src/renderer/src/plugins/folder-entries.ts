import type { PluginServices, PluginSetup } from '@shared/plugin/api'
import { importSetup } from '@shared/plugin/entry'
import { errorMessage, PluginLoadError } from '@shared/plugin/plugin-registry'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Effect, Option } from 'effect'
import { followOriginalUi, mayDraw } from '../lib/slot-contributions'
import { loadSharedModule } from './shared-modules'

const loadImport = Effect.fnUntraced(function* (specifier: string) {
  const loaded = yield* loadSharedModule(specifier)
  if (Option.isNone(loaded)) {
    return yield* new PluginLoadError({
      message: `"${specifier}" is not a module dia shares with plugins`
    })
  }
  return [specifier, loaded.value] as const
})

const loadImports = Effect.fnUntraced(function* (bundle: RendererBundle) {
  const modules = new Map(
    yield* Effect.forEach(bundle.imports, loadImport, { concurrency: 'unbounded' })
  )
  yield* Effect.logDebug('Folder plugin modules loaded', {
    plugin: bundle.manifest.name,
    imports: bundle.imports
  })
  return modules
})

const run = (bundle: RendererBundle, modules: ReadonlyMap<string, unknown>): unknown => {
  const require = (specifier: string): unknown => {
    if (!modules.has(specifier)) {
      throw new Error(`"${specifier}" is not a module dia shares with plugins`)
    }
    return modules.get(specifier)
  }
  const module: { exports: unknown } = { exports: {} }
  const factory = new Function('require', 'module', 'exports', bundle.code)
  factory(require, module, module.exports)
  return module.exports
}

/**
 * Runs `bundle`, the renderer entry the Host compiled for a plugin loaded from a folder, and
 * returns its module exports. Inside the bundle, `require` returns the module `loadSharedModule`
 * loads for each specifier in `bundle.imports`. Fails with a {@link PluginLoadError} when the
 * bundle imports a specifier dia does not share, or throws while it runs.
 */
export const evaluateBundle = Effect.fn('evaluateBundle')(function* (bundle: RendererBundle) {
  const modules = yield* loadImports(bundle)
  return yield* Effect.try({
    try: () => run(bundle, modules),
    catch: (cause) =>
      new PluginLoadError({
        message: `The renderer entry of "${bundle.manifest.name}" failed while it ran: ${errorMessage(cause)}`
      })
  })
})

const addStyle = (plugin: string, css: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const style = document.createElement('style')
      style.dataset.diaPlugin = plugin
      style.textContent = css
      const applyOrIgnore = () => {
        style.media = mayDraw(plugin) ? 'all' : 'not all'
      }
      applyOrIgnore()
      document.head.append(style)
      return { style, stop: followOriginalUi(applyOrIgnore) }
    }),
    ({ style, stop }) =>
      Effect.sync(() => {
        stop()
        style.remove()
      })
  )

/**
 * The setup function of `bundle`'s renderer entry. Running it adds the bundle's CSS to the
 * document as a `<style data-dia-plugin="<name>">` element for as long as the plugin's scope is
 * open, then runs the entry's own setup. The CSS does not apply while the original UI is shown. Fails like {@link evaluateBundle}, or when the entry has
 * no setup function as its default export.
 */
export const setupOfBundle = <Context extends PluginServices>(
  bundle: RendererBundle
): Effect.Effect<PluginSetup<Context>, PluginLoadError> =>
  evaluateBundle(bundle).pipe(
    Effect.flatMap((exports) =>
      importSetup<Context>(`dia-plugin://${bundle.manifest.name}/${bundle.manifest.renderer}`, () =>
        Promise.resolve(exports)
      )
    ),
    Effect.map(
      (setup): PluginSetup<Context> =>
        (ctx) =>
          Effect.gen(function* () {
            if (bundle.css !== undefined) yield* addStyle(bundle.manifest.name, bundle.css)
            yield* setup(ctx)
          })
    )
  )
