import { assert, describe, it } from '@effect/vitest'
import { PLUGIN_API_VERSION } from '@shared/plugin/manifest'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Effect, Exit, Predicate } from 'effect'
import * as esbuild from 'esbuild'
import * as LucideReact from 'lucide-react'
import * as React from 'react'
import { evaluateBundle } from './folder-entries'

const SHARED = ['react', 'effect', 'lucide-react']

const build = (source: string) =>
  Effect.promise(() =>
    esbuild.build({
      stdin: { contents: source, loader: 'tsx', resolveDir: '.' },
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'browser',
      jsx: 'automatic',
      external: SHARED
    })
  ).pipe(Effect.map((result) => result.outputFiles[0]?.text ?? ''))

const bundleOf = (code: string, extra: Partial<RendererBundle> = {}): RendererBundle => ({
  revision: 1,
  manifest: {
    name: 'weather',
    api: PLUGIN_API_VERSION,
    category: 'feature',
    renderer: 'renderer.tsx'
  },
  code,
  imports: SHARED,
  ...extra
})

const INTEROP_SOURCE = `
  import React from 'react'
  import * as Effect from 'effect'
  import { Sun } from 'lucide-react'
  export const probe = () => ({ useState: React.useState, succeed: Effect.Effect.succeed, Sun })
  export default () => Effect.Effect.void
`

const probeOf = (exports: unknown) => {
  assert.isTrue(Predicate.hasProperty(exports, 'probe') && Predicate.isFunction(exports.probe))
  return (exports as { probe: () => Record<string, unknown> }).probe()
}

describe('evaluateBundle', () => {
  it.effect("gives a default import of react the window's React", () =>
    Effect.gen(function* () {
      const exports = yield* evaluateBundle(bundleOf(yield* build(INTEROP_SOURCE)))

      assert.strictEqual(probeOf(exports).useState, React.useState)
    })
  )

  it.effect("gives a namespace import of effect the window's Effect module", () =>
    Effect.gen(function* () {
      const exports = yield* evaluateBundle(bundleOf(yield* build(INTEROP_SOURCE)))

      assert.strictEqual(probeOf(exports).succeed, Effect.succeed)
    })
  )

  it.effect("gives a named import from lucide-react the window's icon component", () =>
    Effect.gen(function* () {
      const exports = yield* evaluateBundle(bundleOf(yield* build(INTEROP_SOURCE)))

      assert.strictEqual(probeOf(exports).Sun, LucideReact.Sun)
    })
  )

  it.effect('fails naming a specifier dia does not share', () =>
    Effect.gen(function* () {
      const exit = yield* evaluateBundle(
        bundleOf('module.exports = require("lodash")', { imports: ['lodash'] })
      ).pipe(Effect.exit)

      assert.isTrue(
        Exit.isFailure(exit) && String(exit.cause).includes('"lodash" is not a module dia shares')
      )
    })
  )

  it.effect('fails with the thrown message when the bundle throws while it runs', () =>
    Effect.gen(function* () {
      const exit = yield* evaluateBundle(
        bundleOf('throw new Error("weather station offline")', { imports: [] })
      ).pipe(Effect.exit)

      assert.isTrue(Exit.isFailure(exit) && String(exit.cause).includes('weather station offline'))
    })
  )
})
