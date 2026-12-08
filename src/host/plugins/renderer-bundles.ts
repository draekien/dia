import { PluginManifest } from '@shared/plugin/manifest'
import { resolvePluginExport } from '@shared/plugin/plugin-export'
import { PluginLoadError } from '@shared/plugin/plugin-registry'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { isRendererSharedModule } from '@shared/plugin/renderer-shared-modules'
import { Context, Effect, FileSystem, Layer, Option, Path, Predicate, Ref, Schema } from 'effect'
import type { Plugin as EsbuildPlugin, OnResolveArgs, OnResolveResult } from 'esbuild'

/**
 * The renderer entries of plugins dia does not ship. `within(root, manifest, use)` runs one load
 * of plugin `manifest.name` from `root`. When dia does not ship the plugin and `manifest` names a
 * `renderer` entry, it compiles that entry first, and fails with a {@link PluginLoadError} naming
 * the file and specifier when a file does not compile or imports a specifier that is not a
 * `RendererSharedModule`, a file inside `root`, or an export of a shipped plugin. When `use`
 * succeeds it keeps the compiled bundle under the next revision, or removes the kept bundle when
 * nothing was compiled; when `use` fails the kept bundle is unchanged. `read(name)` returns the
 * kept bundle, or none.
 */
export class RendererBundles extends Context.Service<
  RendererBundles,
  {
    readonly within: <A, E, R>(
      root: string,
      manifest: PluginManifest,
      use: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | PluginLoadError, R>
    readonly read: (name: string) => Effect.Effect<Option.Option<RendererBundle>>
  }
>()('RendererBundles') {}

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(PluginManifest))

const SCOPED_CSS = 'dia-plugin-css'

interface Compiled {
  readonly code: string
  readonly imports: ReadonlyArray<string>
  readonly css: string | undefined
}

const shippedExports = Effect.fnUntraced(function* (pluginsRoot: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const names = yield* fs.readDirectory(pluginsRoot).pipe(Effect.orElseSucceed(() => []))
  const exports = new Map<string, ReadonlyArray<string>>()
  for (const name of names) {
    const raw = yield* fs
      .readFileString(path.join(pluginsRoot, name, 'plugin.json'))
      .pipe(Effect.option)
    const manifest = Option.flatMap(raw, decodeManifest)
    if (Option.isSome(manifest) && manifest.value.name === name) {
      exports.set(name, manifest.value.exports ?? [])
    }
  }
  return exports as ReadonlyMap<string, ReadonlyArray<string>>
})

const failureMessage = (cause: unknown): string => {
  const errors = Predicate.hasProperty(cause, 'errors') ? cause.errors : undefined
  if (!Array.isArray(errors) || errors.length === 0) return String(cause)
  return errors
    .map((error: { text?: string; location?: { file?: string; line?: number } | null }) => {
      const location = error.location
      const at = location?.file === undefined ? '' : `${location.file}:${location.line ?? 0}: `
      return `${at}${error.text ?? ''}`
    })
    .join('\n')
}

const cssClassPrefix = (plugin: string): string => plugin.replaceAll('-', '_')

/**
 * Builds the {@link RendererBundles} layer. `pluginsRoot` is the directory holding one
 * subdirectory per plugin dia ships; it is read once when the layer is built. Requires
 * `FileSystem` and `Path`.
 */
export const makeRendererBundlesLive = (pluginsRoot: string) =>
  Layer.effect(
    RendererBundles,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const shipped = yield* shippedExports(pluginsRoot)
      const kept = yield* Ref.make<ReadonlyMap<string, RendererBundle>>(new Map())
      const lastRevision = yield* Ref.make(0)

      const isInside = (root: string, file: string): boolean => {
        const relative = path.relative(root, file)
        return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
      }

      const refuse = (text: string): OnResolveResult => ({ errors: [{ text }] })

      const external = (imports: Set<string>, specifier: string): OnResolveResult => {
        imports.add(specifier)
        return { path: specifier, external: true }
      }

      const resolveImport = (
        root: string,
        plugin: string,
        imports: Set<string>,
        args: OnResolveArgs
      ) => {
        if (args.kind === 'entry-point') return undefined
        const specifier = args.path
        if (isRendererSharedModule(specifier)) return external(imports, specifier)
        const exported = resolvePluginExport(specifier, (name) => shipped.get(name))
        if (exported !== undefined) {
          return 'message' in exported ? refuse(exported.message) : external(imports, specifier)
        }
        if (!specifier.startsWith('.') && !path.isAbsolute(specifier)) {
          return refuse(`"${specifier}" is not a module dia shares with plugins`)
        }
        const file = path.resolve(args.resolveDir, specifier)
        if (!isInside(root, file)) {
          return refuse(`"${specifier}" is outside the plugin folder`)
        }
        if (!file.endsWith('.module.css')) return undefined
        return {
          path: `${cssClassPrefix(plugin)}__${path.basename(file)}`,
          namespace: SCOPED_CSS,
          pluginData: file
        }
      }

      const importsPlugin = (
        root: string,
        plugin: string,
        imports: Set<string>
      ): EsbuildPlugin => ({
        name: 'dia-renderer-imports',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => resolveImport(root, plugin, imports, args))
          build.onLoad({ filter: /.*/, namespace: SCOPED_CSS }, (args) =>
            Effect.runPromise(fs.readFileString(String(args.pluginData))).then((contents) => ({
              contents,
              loader: 'local-css' as const,
              resolveDir: path.dirname(String(args.pluginData))
            }))
          )
        }
      })

      const compile = Effect.fn('RendererBundles.compile')(function* (
        root: string,
        plugin: string,
        entry: string
      ) {
        const esbuild = yield* Effect.tryPromise({
          try: () => import('esbuild'),
          catch: (cause) =>
            new PluginLoadError({ message: `Cannot load esbuild: ${failureMessage(cause)}` })
        })
        const imports = new Set<string>()
        const result = yield* Effect.tryPromise({
          try: () =>
            esbuild.build({
              entryPoints: [path.resolve(root, entry)],
              absWorkingDir: root,
              outdir: path.join(root, 'out'),
              bundle: true,
              write: false,
              format: 'cjs',
              platform: 'browser',
              jsx: 'automatic',
              sourcemap: 'inline',
              logLevel: 'silent',
              plugins: [importsPlugin(root, plugin, imports)]
            }),
          catch: (cause) =>
            new PluginLoadError({
              message: `Cannot build the renderer entry "${entry}" of "${plugin}":\n${failureMessage(cause)}`
            })
        })
        const js = result.outputFiles.find((file) => file.path.endsWith('.js'))
        const css = result.outputFiles.find((file) => file.path.endsWith('.css'))
        const compiled: Compiled = {
          code: `${js?.text ?? ''}\n//# sourceURL=dia-plugin://${plugin}/${entry}`,
          imports: [...imports].sort(),
          css: css?.text
        }
        return compiled
      })

      const keep = Effect.fnUntraced(function* (manifest: PluginManifest, compiled: Compiled) {
        const revision = yield* Ref.updateAndGet(lastRevision, (last) => last + 1)
        const bundle: RendererBundle = {
          revision,
          manifest,
          code: compiled.code,
          imports: compiled.imports,
          ...(compiled.css === undefined ? {} : { css: compiled.css })
        }
        yield* Ref.update(kept, (bundles) => new Map(bundles).set(manifest.name, bundle))
        yield* Effect.logInfo('Renderer bundle kept', { plugin: manifest.name, revision })
      })

      const drop = (name: string) =>
        Ref.update(kept, (bundles) => {
          const next = new Map(bundles)
          next.delete(name)
          return next
        })

      const within = <A, E, R>(
        root: string,
        manifest: PluginManifest,
        use: Effect.Effect<A, E, R>
      ): Effect.Effect<A, E | PluginLoadError, R> =>
        Effect.gen(function* () {
          const isShipped = shipped.has(manifest.name)
          if (manifest.renderer === undefined || isShipped) {
            const isOverride = path.resolve(root) !== path.resolve(pluginsRoot, manifest.name)
            if (isShipped && isOverride && manifest.renderer !== undefined) {
              yield* Effect.logWarning('Renderer entry ignored for a shipped plugin', {
                plugin: manifest.name
              })
            }
            const result = yield* use
            yield* drop(manifest.name)
            return result
          }
          const compiled = yield* compile(root, manifest.name, manifest.renderer).pipe(
            Effect.tapError((error) =>
              Effect.logWarning('Renderer entry did not build', {
                plugin: manifest.name,
                message: error.message
              })
            )
          )
          const result = yield* use
          yield* keep(manifest, compiled)
          return result
        })

      const read = (name: string) =>
        Ref.get(kept).pipe(Effect.map((bundles) => Option.fromNullishOr(bundles.get(name))))

      return RendererBundles.of({ within, read })
    })
  )
