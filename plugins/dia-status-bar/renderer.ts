import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { StatusBarItemsSlot } from '@dia-plugin/dia-layout/slots'
import { Effect } from 'effect'
import { PluginLoadEntry } from './plugin-load-entry'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* addEntry(ctx, StatusBarItemsSlot, {
      id: 'plugin-load',
      order: 0,
      side: 'end',
      component: PluginLoadEntry
    })
    yield* Effect.logInfo('Status bar entries added', { plugin: ctx.name })
  })

export default setup
