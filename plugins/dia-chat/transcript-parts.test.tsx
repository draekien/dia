// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList } from '@dia/renderer-plugin'
import type { PaneMessage, ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { PLUGIN_API_VERSION, type PluginManifest } from '@shared/plugin/manifest'
import { makePluginRegistry } from '@shared/plugin/plugin-registry'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Effect, Option, Scope } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setPluginRegistry } from '../../src/renderer/src/lib/slots'
import markdownSetup from '../dia-markdown/renderer'
import { MessageView } from './pane'
import { ToolCallViewsSlot, TranscriptItemViewsSlot } from './slots'
import { PartView, ToolCallRow } from './transcript-parts'

afterEach(cleanup)

const manifest = (name: string): PluginManifest => ({
  name,
  api: PLUGIN_API_VERSION,
  category: 'feature',
  renderer: 'renderer.ts',
  load: 'eager'
})

const declaresViews: PluginSetup<PluginServices> = (ctx) => declareList(ctx, ToolCallViewsSlot)

const addsView =
  (
    component: (props: { readonly part: ToolCallPart }) => React.ReactNode
  ): PluginSetup<PluginServices> =>
  (ctx) =>
    addEntry(ctx, ToolCallViewsSlot, {
      id: 'chart',
      order: 50,
      matches: (part) => part.name === 'mcp__dia__html_preview',
      component
    })

const startPlugins = async (setups: Record<string, PluginSetup<PluginServices>>) => {
  const scope = Effect.runSync(Scope.make())
  const registry = await Effect.runPromise(
    makePluginRegistry<PluginServices>({
      catalog: {
        names: () => Effect.succeed(Object.keys(setups)),
        resolve: (name) => Effect.succeed(Option.some({ root: name, origin: 'default' as const }))
      },
      loader: {
        peek: (name) => Effect.succeed(manifest(name)),
        load: (name, _root, use) =>
          use({
            manifest: manifest(name),
            resolveSetup: Effect.succeed(Option.fromNullishOr(setups[name])),
            importers: []
          })
      },
      extend: (services) => Effect.succeed(services)
    }).pipe(Scope.provide(scope))
  )
  setPluginRegistry(registry)
  await act(() => Effect.runPromise(registry.start()))
}

const ChartView = ({ part }: { readonly part: ToolCallPart }) => (
  <p>chart view of {part.toolCallId}</p>
)

const Broken = (): React.ReactNode => {
  throw new Error('view failed')
}

const previewCall: ToolCallPart = {
  type: 'tool-call',
  toolCallId: 'p1',
  name: 'mcp__dia__html_preview',
  state: 'done',
  input: { title: 'Totals', html: '<p>42</p>' }
}

describe('PartView with tool-call views', () => {
  it('draws a matching tool call with the view a plugin added', async () => {
    await startPlugins({ chat: declaresViews, viewer: addsView(ChartView) })

    render(<PartView part={previewCall} />)

    expect(screen.getByText('chart view of p1')).toBeTruthy()
    expect(screen.queryByText('mcp__dia__html_preview')).toBeNull()
  })

  it('keeps the default row for a tool call no view matches', async () => {
    await startPlugins({ chat: declaresViews, viewer: addsView(ChartView) })

    render(<PartView part={{ type: 'tool-call', toolCallId: 'r1', name: 'Read', state: 'done' }} />)

    expect(screen.getByText('Read')).toBeTruthy()
    expect(screen.queryByText(/chart view/)).toBeNull()
  })

  it('falls back to the default row when the view throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await startPlugins({ chat: declaresViews, viewer: addsView(Broken) })

    render(<PartView part={previewCall} />)

    expect(screen.getByText('mcp__dia__html_preview')).toBeTruthy()
    vi.restoreAllMocks()
  })
})

describe('MessageView with tool-call views', () => {
  it('draws the view in a turn restored from history', async () => {
    await startPlugins({ chat: declaresViews, viewer: addsView(ChartView) })
    const restored: PaneMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [previewCall, { type: 'text', content: 'Here are the totals.' }]
    }

    render(<MessageView message={restored} />)

    expect(screen.getByText('chart view of p1')).toBeTruthy()
  })

  it('lays the view outside the steps section of a live turn', async () => {
    await startPlugins({ chat: declaresViews, viewer: addsView(ChartView) })
    const live: PaneMessage = {
      id: 'a2',
      role: 'assistant',
      parts: [
        {
          type: 'tool-call',
          toolCallId: 'r1',
          name: 'Read',
          state: 'done',
          startedAt: 1_000,
          endedAt: 2_000
        },
        { ...previewCall, startedAt: 3_000, endedAt: 4_000 },
        { type: 'text', content: 'Here are the totals.', startedAt: 5_000 }
      ]
    }

    render(<MessageView message={live} />)

    expect(screen.getByText('chart view of p1').closest('details')).toBeNull()
  })
})

describe('ToolCallRow image thumbnails', () => {
  const readShot: ToolCallPart = {
    type: 'tool-call',
    toolCallId: 'r1',
    name: 'Read',
    state: 'done',
    output: 'image',
    imagePaths: ['C:/shots/a.png', 'C:/shots/b.png']
  }

  it('shows a thumbnail of each image under the row, outside its output disclosure', () => {
    render(<ToolCallRow part={readShot} />)

    const thumbnails = screen.getAllByRole('button', { name: /^Open / })
    expect(thumbnails.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open a.png',
      'Open b.png'
    ])
    expect(thumbnails.every((button) => button.closest('details') === null)).toBe(true)
  })

  it('shows no thumbnail while the call is still running', () => {
    const { container } = render(<ToolCallRow part={{ ...readShot, state: 'running' }} />)

    expect(container.querySelector('img')).toBeNull()
  })
})

describe('MessageView local images', () => {
  it('draws a relative image path in a reply from the pane directory', async () => {
    await startPlugins({ chat: declaresViews, markdown: markdownSetup })
    const reply: PaneMessage = {
      id: 'a3',
      role: 'assistant',
      parts: [{ type: 'text', content: '![chart](out/chart.png)' }]
    }

    render(<MessageView message={reply} cwd="/repo" />)

    expect(screen.getByRole('img', { name: 'chart' }).getAttribute('src')).toBe(
      `dia-media://file/?path=${encodeURIComponent('/repo/out/chart.png')}`
    )
  })
})

const BatchView = ({ paneId, itemId }: { readonly paneId: string; readonly itemId: string }) => (
  <p>
    batch {itemId} of {paneId}
  </p>
)

describe('MessageView with transcript item views', () => {
  const PANE = '00000000-0000-4000-8000-000000000000'
  const batchItem: PaneMessage = {
    id: 'batch-1',
    role: 'plugin',
    parts: [],
    plugin: 'dia-thread-scripts',
    kind: 'script-batch'
  }
  const declaresItemViews: PluginSetup<PluginServices> = (ctx) =>
    declareList(ctx, TranscriptItemViewsSlot)
  const addsItemView =
    (
      kind: string,
      component: (props: { readonly paneId: string; readonly itemId: string }) => React.ReactNode
    ): PluginSetup<PluginServices> =>
    (ctx) =>
      addEntry(ctx, TranscriptItemViewsSlot, {
        id: 'batch',
        order: 50,
        plugin: 'dia-thread-scripts',
        kind,
        component
      })
  it('draws a plugin item with the view for its plugin and kind, given its pane and item id', async () => {
    await startPlugins({
      chat: declaresItemViews,
      scripts: addsItemView('script-batch', BatchView)
    })

    render(<MessageView message={batchItem} paneId={PANE} />)

    expect(screen.getByText(`batch batch-1 of ${PANE}`)).toBeTruthy()
  })

  it('draws nothing for a plugin item no view matches', async () => {
    await startPlugins({ chat: declaresItemViews, scripts: addsItemView('other-kind', BatchView) })

    const { container } = render(<MessageView message={batchItem} paneId={PANE} />)

    expect(container.textContent).toBe('')
  })

  it('draws nothing for a plugin item whose view throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await startPlugins({ chat: declaresItemViews, scripts: addsItemView('script-batch', Broken) })

    const { container } = render(<MessageView message={batchItem} paneId={PANE} />)

    expect(container.textContent).toBe('')
    vi.restoreAllMocks()
  })
})
