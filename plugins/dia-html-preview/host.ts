import { type HostPluginContext, isRunScope, type PluginSetup } from '@dia/plugin'
import { ToolsKey } from '@dia-plugin/dia-tools/tools'
import { Effect } from 'effect'
import { htmlPreviewTool } from './tool'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  ctx.whenProvided([ToolsKey], ({ tools }) =>
    tools
      .register(htmlPreviewTool(ctx.window), { when: isRunScope })
      .pipe(Effect.tap(() => Effect.logInfo('html_preview registered', { plugin: ctx.name })))
  )

export default setup
