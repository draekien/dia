// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Deferred, Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyStoredTheme, ThemeProvider, useTheme } from './theme-provider'

const installBridge = (storedSettings: () => Promise<Record<string, unknown>>) => {
  const bridge = { storedSettings: vi.fn(storedSettings), setTitleBarOverlay: vi.fn() }
  Object.assign(window, { dia: bridge })
  return bridge
}

function Probe() {
  const { theme, setTheme } = useTheme()
  return (
    <button type="button" onClick={() => setTheme('light')}>
      {theme}
    </button>
  )
}

const renderProvider = () =>
  act(async () =>
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )
  )

const isDark = () => document.documentElement.classList.contains('dark')

beforeEach(() => {
  document.documentElement.classList.add('dark')
  window.matchMedia = vi.fn(
    () =>
      ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }) as unknown as MediaQueryList
  )
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  Reflect.deleteProperty(window, 'dia')
})

describe('applyStoredTheme', () => {
  it('applies the theme of localStorage before anything renders', () => {
    localStorage.setItem('dia.theme', 'light')

    applyStoredTheme()

    expect(isDark()).toBe(false)
  })

  it('leaves the document as it is when no theme is stored', () => {
    applyStoredTheme()

    expect(isDark()).toBe(true)
  })
})

describe('ThemeProvider', () => {
  it('uses the theme of localStorage without asking the Host', async () => {
    localStorage.setItem('dia.theme', 'light')
    const bridge = installBridge(async () => ({ theme: 'dark' }))

    await renderProvider()

    expect([
      screen.getByRole('button').textContent,
      isDark(),
      bridge.storedSettings.mock.calls
    ]).toEqual(['light', false, []])
  })

  it('keeps the theme set before the update', async () => {
    installBridge(async () => ({ theme: 'light' }))

    await renderProvider()

    expect([
      screen.getByRole('button').textContent,
      localStorage.getItem('dia.theme'),
      isDark()
    ]).toEqual(['light', 'light', false])
  })

  it('keeps a theme chosen while the stored settings are read', async () => {
    const answer = Effect.runSync(Deferred.make<Record<string, unknown>>())
    installBridge(() => Effect.runPromise(Deferred.await(answer)))
    await renderProvider()

    fireEvent.click(screen.getByRole('button'))
    await act(async () => Effect.runSync(Deferred.succeed(answer, { theme: 'dark' })))

    expect([screen.getByRole('button').textContent, localStorage.getItem('dia.theme')]).toEqual([
      'light',
      'light'
    ])
  })

  it('follows the system and writes nothing when no theme was ever chosen', async () => {
    installBridge(async () => ({}))

    await renderProvider()

    expect([
      screen.getByRole('button').textContent,
      localStorage.getItem('dia.theme'),
      isDark()
    ]).toEqual(['system', null, false])
  })
})
