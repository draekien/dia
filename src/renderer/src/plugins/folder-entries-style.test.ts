// @vitest-environment jsdom
import { assert, describe, it } from '@effect/vitest'
import type { PluginServices } from '@shared/plugin/api'
import { PLUGIN_API_VERSION } from '@shared/plugin/manifest'
import type { RendererBundle } from '@shared/plugin/renderer-bundle'
import { Effect, Exit, Scope } from 'effect'
import { setupOfBundle } from './folder-entries'

const CSS = '.weather_card_card { padding: 4px }'

const bundle: RendererBundle = {
  revision: 1,
  manifest: {
    name: 'weather',
    api: PLUGIN_API_VERSION,
    category: 'feature',
    renderer: 'renderer.tsx'
  },
  code: 'module.exports.default = () => require("effect").Effect.void',
  imports: ['effect'],
  css: CSS
}

const styleOf = (plugin: string) =>
  document.head.querySelector(`style[data-dia-plugin="${plugin}"]`)

describe('setupOfBundle', () => {
  it.effect("adds the bundle's CSS while the plugin's scope is open and removes it on close", () =>
    Effect.gen(function* () {
      const setup = yield* setupOfBundle<PluginServices>(bundle)
      const scope = yield* Scope.make()

      yield* setup({ name: 'weather' } as PluginServices).pipe(Scope.provide(scope))
      const whileOpen = styleOf('weather')?.textContent
      yield* Scope.close(scope, Exit.void)

      assert.deepStrictEqual(
        { whileOpen, afterClose: styleOf('weather') },
        { whileOpen: CSS, afterClose: null }
      )
    })
  )
})
