// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './app'
import { startRendererRegistry } from './lib/renderer-registry.fake'
import { setShippedPlugins, showOriginalUi } from './lib/slot-contributions'
import { fillSlot, RootSlot } from './lib/slots'

vi.mock('./components/window-status', () => ({ WindowStatus: () => null }))

const SHORTCUT = { code: 'KeyO', key: 'Ø', ctrlKey: true, altKey: true, shiftKey: true }

const renderReplacedApp = async () => {
  setShippedPlugins(['dia-layout'])
  await act(() =>
    startRendererRegistry({
      'dia-layout': (ctx) => fillSlot(ctx, RootSlot, () => <p>dia layout</p>),
      mine: (ctx) =>
        fillSlot(ctx, RootSlot, () => (
          <button type="button" onKeyDown={(event) => event.stopPropagation()}>
            my layout
          </button>
        ))
    })
  )
  render(<App />)
}

afterEach(() => {
  cleanup()
  showOriginalUi(false)
  setShippedPlugins([])
})

describe('App', () => {
  it('shows dia’s original UI on Mod+Alt+Shift+O, even when a plugin stops key events', async () => {
    await renderReplacedApp()

    fireEvent.keyDown(screen.getByRole('button', { name: 'my layout' }), SHORTCUT)

    expect(screen.getByText('dia layout')).toBeTruthy()
    expect(screen.queryByText('my layout')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe("Showing dia's original UI")
  })

  it('shows the plugins again from the strip, and removes the strip', async () => {
    await renderReplacedApp()
    fireEvent.keyDown(window, SHORTCUT)

    fireEvent.click(screen.getByRole('button', { name: 'Show plugins again' }))

    expect(screen.getByRole('button', { name: 'my layout' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it.each(['ctrlKey', 'altKey', 'shiftKey'])('ignores the key without %s', async (modifier) => {
    await renderReplacedApp()

    fireEvent.keyDown(window, { ...SHORTCUT, [modifier]: false })

    expect(screen.getByRole('button', { name: 'my layout' })).toBeTruthy()
  })
})
