// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test reads the shipped plugin sources from disk.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the test builds paths into the plugins directory.
import { dirname, join, relative } from 'node:path'
import { assert, describe, it } from '@effect/vitest'

const PLUGINS = 'plugins'
const RUNTIME_SRC_IMPORT =
  /(?:import|export)\s+(?!type\b)[^']*from\s+'(?:@shared\/|(?:\.\.\/)+src\/)/
const PLUGIN_IMPORT = /(?:from\s+|import\s*\(?\s*)'(\.{1,2}\/[^']+|@dia-plugin\/[^']+)'/g

const hostEntries = readdirSync(PLUGINS).flatMap((name) => {
  const manifest = JSON.parse(readFileSync(join(PLUGINS, name, 'plugin.json'), 'utf8'))
  return typeof manifest.host === 'string' ? [{ plugin: name, entry: manifest.host as string }] : []
})

const resolveSource = (specifier: string): string | undefined =>
  [specifier, `${specifier}.ts`, `${specifier}.tsx`, join(specifier, 'index.ts')].find(
    (candidate) => /\.tsx?$/.test(candidate) && existsSync(candidate)
  )

const sourcePath = (importer: string, specifier: string): string =>
  specifier.startsWith('@dia-plugin/')
    ? join(PLUGINS, specifier.slice('@dia-plugin/'.length))
    : join(dirname(importer), specifier)

const hostSources = (pluginRoot: string, entry: string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const pending = [join(pluginRoot, entry)]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(PLUGIN_IMPORT)) {
      const imported = resolveSource(sourcePath(file, specifier ?? ''))
      if (imported?.startsWith(PLUGINS)) pending.push(imported)
    }
  }
  return [...seen]
}

describe('host plugin sources', () => {
  for (const { plugin, entry } of hostEntries) {
    it(`${plugin} loads no runtime value from src/ into its host entry, which the installer does not package: export it from @dia/plugin`, () => {
      const root = join(PLUGINS, plugin)
      const offenders = hostSources(root, entry)
        .filter((file) => RUNTIME_SRC_IMPORT.test(readFileSync(file, 'utf8')))
        .map((file) => relative(PLUGINS, file))

      assert.deepStrictEqual(offenders, [])
    })
  }
})
