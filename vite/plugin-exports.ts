// @effect-diagnostics-next-line nodeBuiltinImport:off -- a Vite plugin's resolveId runs at build time, not inside any Effect.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a Vite plugin's resolveId runs at build time, not inside any Effect.
import { join } from 'node:path'
import { Schema } from 'effect'
import { normalizePath, type Plugin } from 'vite'
import { PluginManifest } from '../src/shared/plugin/manifest.ts'
import { resolvePluginExport } from '../src/shared/plugin/plugin-export.ts'

const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(PluginManifest))

const exportsIn = (pluginsDir: string, plugin: string): ReadonlyArray<string> | undefined => {
  const manifestPath = join(pluginsDir, plugin, 'plugin.json')
  if (!existsSync(manifestPath)) return undefined
  return decodeManifest(readFileSync(manifestPath, 'utf8')).exports ?? []
}

/**
 * A Vite plugin that resolves `@dia-plugin/<name>/<file>` to `<pluginsDir>/<name>/<file>.ts` when
 * `<pluginsDir>/<name>/plugin.json` lists `<file>.ts` in `exports`, and fails the build with
 * `resolvePluginExport`'s message otherwise. Add it to the renderer build; `pluginsDir` is the
 * absolute path of the repo's `plugins` directory.
 */
export const diaPluginExports = (pluginsDir: string): Plugin => {
  const exportsOf = (plugin: string) => exportsIn(pluginsDir, plugin)
  return {
    name: 'dia-plugin-exports',
    enforce: 'pre',
    resolveId(source) {
      const target = resolvePluginExport(source, exportsOf)
      if (target === undefined) return null
      if ('message' in target) this.error(target.message)
      return normalizePath(join(pluginsDir, target.plugin, target.file))
    }
  }
}

const EXPORT_LOADERS = 'virtual:dia-plugin-exports'
const RESOLVED_EXPORT_LOADERS = `\0${EXPORT_LOADERS}`

/**
 * A Vite plugin that serves `virtual:dia-plugin-exports`, whose default export maps every
 * `@dia-plugin/<name>/<file>` specifier that a plugin under `pluginsDir` lists in `exports` to a
 * function importing that module. The renderer uses it to give a folder plugin's renderer entry
 * the same module instances the rest of the window imports. Add it to the renderer build and to
 * vitest; `pluginsDir` is the absolute path of the repo's `plugins` directory.
 */
export const diaPluginExportLoaders = (pluginsDir: string): Plugin => ({
  name: 'dia-plugin-export-loaders',
  resolveId(source) {
    return source === EXPORT_LOADERS ? RESOLVED_EXPORT_LOADERS : null
  },
  load(id) {
    if (id !== RESOLVED_EXPORT_LOADERS) return null
    const specifiers = readdirSync(pluginsDir).flatMap((plugin) =>
      (exportsIn(pluginsDir, plugin) ?? []).map(
        (file) => `@dia-plugin/${plugin}/${file.replace(/\.ts$/, '')}`
      )
    )
    const entries = specifiers.map(
      (specifier) => `  ${JSON.stringify(specifier)}: () => import(${JSON.stringify(specifier)})`
    )
    return `export default {\n${entries.join(',\n')}\n}\n`
  }
})
