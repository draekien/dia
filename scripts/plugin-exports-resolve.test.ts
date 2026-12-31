// @effect-diagnostics nodeBuiltinImport:off -- the test compares the paths a Vite plugin resolves at build time.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { describe, expect, it } from 'vitest'
import { diaPluginExports } from '../vite/plugin-exports'

const PLUGINS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins')

const idOf = (source: string) => {
  const { resolveId } = diaPluginExports(PLUGINS_DIR)
  if (typeof resolveId !== 'function') throw new Error('resolveId is not a function')
  return Reflect.apply(resolveId, {}, [source, undefined, {}])
}

describe('diaPluginExports', () => {
  it('gives an export the same id as a relative import of its file', () => {
    const relativeImport = normalizePath(resolve(PLUGINS_DIR, 'dia-workspace', 'workspace.ts'))

    expect(idOf('@dia-plugin/dia-workspace/workspace')).toBe(relativeImport)
  })
})
