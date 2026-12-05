import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { ToolCallViewsSlot } from '@dia-plugin/dia-chat/slots'
import { Effect } from 'effect'
import { isShownPreview, PreviewCard } from './preview-card'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* addEntry(ctx, ToolCallViewsSlot, {
      id: 'html-preview',
      order: 50,
      matches: isShownPreview,
      component: PreviewCard
    })
    yield* Effect.logInfo('html_preview view added', { plugin: ctx.name })
  })

export default setup
