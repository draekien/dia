import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { TranscriptItemViewsSlot } from '@dia-plugin/dia-chat/slots'
import { ProjectSettingsSlot } from '@dia-plugin/dia-threads/slots'
import { Effect } from 'effect'
import { createElement } from 'react'
import { ScriptBatchItem } from './batch-view'
import { SCRIPT_BATCH_KIND, THREAD_SCRIPTS_PLUGIN } from './calls'
import { ThreadScriptsSection } from './scripts-settings'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* addEntry(ctx, ProjectSettingsSlot, {
      id: 'thread-scripts',
      order: 20,
      component: ({ project }) => createElement(ThreadScriptsSection, { project })
    })
    yield* addEntry(ctx, TranscriptItemViewsSlot, {
      id: 'script-batch',
      order: 10,
      plugin: THREAD_SCRIPTS_PLUGIN,
      kind: SCRIPT_BATCH_KIND,
      component: ScriptBatchItem
    })
  })

export default setup
