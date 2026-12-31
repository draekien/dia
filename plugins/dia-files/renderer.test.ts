// @vitest-environment jsdom
import type { ListEntryKey, PluginServices, PluginSetup } from '@dia/plugin'
import { declareList } from '@dia/renderer-plugin'
import { PanelsSlot, RightPanelKey } from '@dia-plugin/dia-chat/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import type { PluginRegistry } from '@shared/plugin/plugin-registry'
import { Effect, Option } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import { FilesKey } from './files'
import files from './renderer'

const opened: Array<{ readonly paneId: PaneId; readonly panel: ListEntryKey }> = []

const chat: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* declareList(ctx, PanelsSlot)
    yield* ctx.provide(RightPanelKey, { open: (paneId, panel) => opened.push({ paneId, panel }) })
  })

const PANE = '00000000-0000-4000-8000-000000000101'

const isProvided = (registry: PluginRegistry): Promise<boolean> =>
  Effect.runPromise(
    Effect.map(
      registry.use(FilesKey, () => Effect.void),
      Option.isSome
    )
  )

beforeEach(() => {
  opened.length = 0
})

describe('the files service', () => {
  it('opens the File panel in the right panel of the pane', async () => {
    const registry = await startRendererRegistry({ 'dia-chat': chat, 'dia-files': files })

    await Effect.runPromise(
      registry.use(FilesKey, (service) => Effect.sync(() => service.openFile(PANE, 'README.md', 3)))
    )

    expect(opened).toEqual([{ paneId: PANE, panel: { plugin: 'dia-files', id: 'file' } }])
  })

  it('is absent while no plugin provides the right panel, and again once that plugin unloads', async () => {
    const alone = await startRendererRegistry({ 'dia-files': files })
    const withoutChat = await isProvided(alone)
    const registry = await startRendererRegistry({ 'dia-chat': chat, 'dia-files': files })
    const withChat = await isProvided(registry)

    await Effect.runPromise(registry.unload('dia-chat'))

    expect([withoutChat, withChat, await isProvided(registry)]).toEqual([false, true, false])
  })
})
