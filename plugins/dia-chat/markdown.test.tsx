// @vitest-environment jsdom
import type { PluginServices, PluginSetup } from '@dia/plugin'
import { FilesKey } from '@dia-plugin/dia-files/files'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../src/renderer/src/lib/renderer-registry.fake'
import markdown from '../dia-markdown/renderer'
import { Markdown } from './markdown'
import { PaneDirectoryContext } from './pane-directory'
import { PaneIdContext } from './pane-id'

const CONTENT = 'Read **the plan**\nthen reply.'

afterEach(cleanup)

describe('Markdown in the chat', () => {
  it('renders formatted Markdown while dia-markdown provides it', async () => {
    await startRendererRegistry({ 'dia-markdown': markdown })
    render(<Markdown content={CONTENT} />)
    expect((await screen.findByText('the plan')).tagName).toBe('STRONG')
  })

  it('shows the plain text with its line breaks while dia-markdown is not loaded', async () => {
    await startRendererRegistry({})
    const { container } = render(<Markdown content={CONTENT} />)
    const paragraph = container.querySelector('p')
    expect([paragraph?.textContent, paragraph?.className]).toEqual([
      CONTENT,
      expect.stringContaining('whitespace-pre-wrap')
    ])
  })

  it('falls back to plain text when dia-markdown unloads', async () => {
    const registry = await startRendererRegistry({ 'dia-markdown': markdown })
    render(<Markdown content={CONTENT} />)
    await act(() => Effect.runPromise(registry.unload('dia-markdown')))
    expect(screen.queryByText('the plan')).toBeNull()
    expect(screen.getByText(/Read \*\*the plan\*\*/)).toBeTruthy()
  })
})

describe('file links in the chat', () => {
  const PANE_ID = '30000000-0000-4000-8000-000000000001'

  const filesPlugin = (openFile: (paneId: string, path: string, line?: number) => void) =>
    ((ctx) => ctx.provide(FilesKey, { openFile })) satisfies PluginSetup<PluginServices>

  const renderInPane = (paneId: string | undefined) =>
    render(
      <PaneIdContext value={paneId}>
        <PaneDirectoryContext value="/work">
          <Markdown content="Open `src/a.ts:3`." />
        </PaneDirectoryContext>
      </PaneIdContext>
    )

  it('opens the named file at its line in the pane the reply belongs to', async () => {
    const openFile = vi.fn()
    await startRendererRegistry({ 'dia-markdown': markdown, 'dia-files': filesPlugin(openFile) })
    renderInPane(PANE_ID)

    fireEvent.click(await screen.findByTitle('Open src/a.ts in the File panel'))

    expect(openFile).toHaveBeenCalledWith(PANE_ID, 'src/a.ts', 3)
  })

  it('draws no file link outside a pane', async () => {
    await startRendererRegistry({ 'dia-markdown': markdown, 'dia-files': filesPlugin(vi.fn()) })
    const { container } = renderInPane(undefined)

    await screen.findByText('src/a.ts:3')
    expect(container.querySelector('[data-file-link]')).toBeNull()
  })

  it('draws no file link while dia-files is not loaded', async () => {
    await startRendererRegistry({ 'dia-markdown': markdown })
    const { container } = renderInPane(PANE_ID)

    await screen.findByText('src/a.ts:3')
    expect(container.querySelector('[data-file-link]')).toBeNull()
  })
})
