import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry } from '@dia/renderer-plugin'
import { PanelsSlot, RightPanelKey } from '@dia-plugin/dia-chat/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { Effect } from 'effect'
import { createElement } from 'react'
import { FilePanel } from './file-panel'
import { FilesKey } from './files'
import { makeShownFiles } from './shown-files'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const shownFiles = makeShownFiles()
    const panel = { plugin: ctx.name, id: 'file' }
    yield* ctx.whenProvided([RightPanelKey], ({ [RightPanelKey.name]: rightPanel }) =>
      ctx.provide(FilesKey, {
        openFile: (paneId, path, line) => {
          const shownLine =
            line !== undefined && Number.isInteger(line) && line > 0 ? line : undefined
          Effect.runFork(Effect.logDebug('Opening a file', { paneId, path, line: shownLine }))
          shownFiles.show(paneId, path, shownLine)
          rightPanel.open(paneId, panel)
        }
      })
    )
    yield* addEntry(ctx, PanelsSlot, {
      id: panel.id,
      order: 70,
      title: 'File',
      component: ({ paneId }: { readonly paneId: PaneId }) =>
        createElement(FilePanel, { paneId, shownFiles })
    })
    yield* Effect.logInfo('File panel added', { plugin: ctx.name })
  })

export default setup
