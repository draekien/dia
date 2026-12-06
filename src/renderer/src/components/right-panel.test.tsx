// @vitest-environment jsdom
import { RegistryContext } from '@effect/atom-react'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  openRightPanel,
  RIGHT_PANEL_MIN_WIDTH,
  type RightPanelView,
  TRANSCRIPT_MIN_WIDTH
} from '../lib/right-panel'
import { appRegistry } from '../lib/workspace-atoms'
import { RightPanel, RightPanelToggle } from './right-panel'
import { TooltipProvider } from './ui/tooltip'

const PANE_A = 'pane-a'
const PANE_B = 'pane-b'
const KEY_STEP = 16
const SHIFT_KEY_STEP = 64

let paneWidth = 1200
const paneObservers = new Set<() => void>()

const resizePane = (width: number) => {
  paneWidth = width
  act(() => {
    for (const notify of paneObservers) notify()
  })
}

const panel = (plugin: string, id: string, title: string): RightPanelView => ({
  key: { plugin, id },
  id,
  order: 0,
  title,
  component: ({ paneId }) => <p>{`${title} body for ${paneId}`}</p>
})

const FILES = panel('example', 'files', 'Files')
const DIFF = panel('git', 'diff', 'Diff')

const Tab = ({
  paneId,
  panels
}: {
  readonly paneId: string
  readonly panels: ReadonlyArray<RightPanelView>
}) => (
  <RegistryContext.Provider value={appRegistry}>
    <TooltipProvider>
      <RightPanelToggle paneId={paneId} />
      <div
        ref={(element) => {
          if (element)
            Object.defineProperty(element, 'clientWidth', {
              configurable: true,
              get: () => paneWidth
            })
        }}
      >
        <p>transcript</p>
        <RightPanel paneId={paneId} panels={panels} />
      </div>
    </TooltipProvider>
  </RegistryContext.Provider>
)

const showTab = (paneId: string, panels: ReadonlyArray<RightPanelView>, width = 1200) => {
  paneWidth = width
  return render(<Tab paneId={paneId} panels={panels} />)
}

const toggle = () => screen.queryByRole('button', { name: 'Right panel' })
const region = (name: string) => screen.queryByRole('complementary', { name })
const resizeHandle = () => screen.getByRole('separator', { name: 'Resize panel' })
const pressCtrlAltB = () =>
  fireEvent.keyDown(document, { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true })

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
  globalThis.ResizeObserver = class {
    readonly #notify: () => void
    constructor(callback: ResizeObserverCallback) {
      this.#notify = () => callback([], this)
    }
    observe() {
      paneObservers.add(this.#notify)
    }
    unobserve() {}
    disconnect() {
      paneObservers.delete(this.#notify)
    }
  }
})
beforeEach(() => appRegistry.reset())
afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  appRegistry.reset()
})

describe('RightPanelToggle', () => {
  it('is hidden while the tab has no panel', () => {
    showTab(PANE_A, [])
    expect(toggle()).toBeNull()
  })

  it('shows unpressed with the region closed once a panel is added', () => {
    showTab(PANE_A, [FILES])
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
    expect(region('Files')).toBeNull()
  })

  it('opens the region on click and closes it on a second click', () => {
    showTab(PANE_A, [FILES])
    fireEvent.click(toggle() as HTMLElement)
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(`Files body for ${PANE_A}`)).toBeTruthy()

    fireEvent.click(toggle() as HTMLElement)

    expect(region('Files')).toBeNull()
  })

  it('opens the region on Ctrl Alt B and closes it on the next press', () => {
    showTab(PANE_A, [FILES])
    pressCtrlAltB()
    expect(region('Files')).toBeTruthy()
    pressCtrlAltB()
    expect(region('Files')).toBeNull()
  })

  it('does not open the region on Ctrl Shift B, the session rail shortcut', () => {
    showTab(PANE_A, [FILES])
    fireEvent.keyDown(document, { key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true })
    expect(region('Files')).toBeNull()
  })

  it('hides when the last panel is removed', () => {
    const { rerender } = showTab(PANE_A, [FILES])
    rerender(<Tab paneId={PANE_A} panels={[]} />)
    expect(toggle()).toBeNull()
  })
})

describe('openRightPanel', () => {
  it('opens a closed region on the named panel of that tab only', () => {
    const { unmount } = showTab(PANE_A, [FILES, DIFF])
    act(() => openRightPanel(PANE_A, { plugin: 'git', id: 'diff' }))
    expect(region('Diff')).toBeTruthy()
    unmount()

    showTab(PANE_B, [FILES, DIFF])
    expect(region('Diff')).toBeNull()
    expect(region('Files')).toBeNull()
  })

  it('switches an open region to the named panel', () => {
    showTab(PANE_A, [FILES, DIFF])
    fireEvent.click(toggle() as HTMLElement)
    act(() => openRightPanel(PANE_A, { plugin: 'git', id: 'diff' }))
    expect(screen.getByText(`Diff body for ${PANE_A}`)).toBeTruthy()
  })
})

describe('RightPanel', () => {
  it('keeps each tab open or closed on its own', () => {
    const { unmount } = showTab(PANE_A, [FILES])
    fireEvent.click(toggle() as HTMLElement)
    unmount()

    const tabB = showTab(PANE_B, [FILES])
    expect(region('Files')).toBeNull()
    tabB.unmount()

    showTab(PANE_A, [FILES])
    expect(region('Files')).toBeTruthy()
  })

  const valueNow = () => Number(resizeHandle().getAttribute('aria-valuenow'))
  const valueMax = () => Number(resizeHandle().getAttribute('aria-valuemax'))
  const openIn = (width: number) => {
    showTab(PANE_A, [FILES], width)
    fireEvent.click(toggle() as HTMLElement)
  }
  const press = (key: string, shiftKey = false) =>
    fireEvent.keyDown(resizeHandle(), { key, shiftKey })
  const drag = (drawnWidth: number, path: ReadonlyArray<number>) => {
    const shownRegion = region('Files') as HTMLElement
    shownRegion.getBoundingClientRect = () => new DOMRect(0, 0, drawnWidth, 0)
    const handle = resizeHandle()
    handle.setPointerCapture = () => {}
    const [start, ...moves] = path
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: start })
    for (const clientX of moves) fireEvent.pointerMove(handle, { pointerId: 1, clientX })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: path.at(-1) })
  }

  it('opens at one third of the pane', () => {
    openIn(1200)
    expect(Number.parseFloat((region('Files') as HTMLElement).style.width)).toBeCloseTo(100 / 3)
    expect(valueNow()).toBe(1200 / 3)
  })

  it('keeps one third of the pane as the pane widens', () => {
    openIn(1200)
    resizePane(1800)
    expect(valueNow()).toBe(1800 / 3)
  })

  it('widens by one step on ArrowLeft and keeps that width for its tab only', () => {
    const { unmount } = showTab(PANE_A, [FILES])
    fireEvent.click(toggle() as HTMLElement)
    press('ArrowLeft')
    expect(valueNow()).toBe(1200 / 3 + KEY_STEP)
    unmount()

    showTab(PANE_B, [FILES])
    fireEvent.click(toggle() as HTMLElement)
    expect(valueNow()).toBe(1200 / 3)
  })

  it('narrows by one step on ArrowRight', () => {
    openIn(1200)
    press('ArrowRight')
    expect(valueNow()).toBe(1200 / 3 - KEY_STEP)
  })

  it('widens by a large step on Shift ArrowLeft', () => {
    openIn(1200)
    press('ArrowLeft', true)
    expect(valueNow()).toBe(1200 / 3 + SHIFT_KEY_STEP)
  })

  it('widens to the width that leaves the transcript its minimum on End', () => {
    openIn(1200)
    press('End')
    expect(valueNow()).toBe(1200 - TRANSCRIPT_MIN_WIDTH)
  })

  it('does not widen past the width that leaves the transcript its minimum', () => {
    openIn(1200)
    press('End')
    press('ArrowLeft')
    expect(valueNow()).toBe(1200 - TRANSCRIPT_MIN_WIDTH)
  })

  it('returns to one third of the pane on Home', () => {
    openIn(1200)
    press('ArrowLeft')
    press('Home')
    expect(valueNow()).toBe(1200 / 3)
  })

  it('returns to one third of the pane on a double-click of the edge', () => {
    openIn(1200)
    press('ArrowLeft')
    fireEvent.doubleClick(resizeHandle())
    expect(valueNow()).toBe(1200 / 3)
  })

  it('reports as its maximum the width that leaves the transcript its minimum', () => {
    openIn(1200)
    expect(valueMax()).toBe(1200 - TRANSCRIPT_MIN_WIDTH)
  })

  it('reports a new maximum when the pane resizes', () => {
    openIn(1200)
    resizePane(1800)
    expect(valueMax()).toBe(1800 - TRANSCRIPT_MIN_WIDTH)
  })

  it('keeps its minimum width in a pane too narrow for both minimums', () => {
    openIn(560)
    const shownRegion = region('Files') as HTMLElement
    expect(valueNow()).toBe(RIGHT_PANEL_MIN_WIDTH)
    expect(valueMax()).toBe(RIGHT_PANEL_MIN_WIDTH)
    expect(shownRegion.style.minWidth).toBe(`${RIGHT_PANEL_MIN_WIDTH}px`)
    expect(shownRegion.style.maxWidth).toBe(`calc(100% - ${TRANSCRIPT_MIN_WIDTH}px)`)
  })

  it('keeps one third after a key step in a pane that pins it at its minimum', () => {
    openIn(560)
    press('ArrowLeft')
    resizePane(1800)
    expect(valueNow()).toBe(1800 / 3)
  })

  it('widens as the left edge is dragged left', () => {
    openIn(1500)
    drag(1500 / 3, [800, 700])
    expect(valueNow()).toBe(600)
  })

  it('keeps the dragged share of the pane as the pane widens', () => {
    openIn(1500)
    drag(1500 / 3, [800, 700])
    resizePane(2100)
    expect(valueNow()).toBe(Math.round((600 / 1500) * 2100))
  })

  it('follows the pane after a drag that returns to its start', () => {
    openIn(1200)
    drag(1200 / 3, [800, 700, 800])
    expect((region('Files') as HTMLElement).style.width).toMatch(/%$/)
  })

  it('keeps one third after a click on the edge', () => {
    openIn(1200)
    drag(1200 / 3, [800])
    expect((region('Files') as HTMLElement).style.width).toMatch(/%$/)
    expect(valueNow()).toBe(1200 / 3)
  })

  it('names the only panel in its header without a switcher', () => {
    showTab(PANE_A, [FILES])
    fireEvent.click(toggle() as HTMLElement)
    expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Panel' })).toBeNull()
  })

  it('switches to the panel chosen in the switcher, drawn for the tab', async () => {
    showTab(PANE_A, [FILES, DIFF])
    fireEvent.click(toggle() as HTMLElement)
    expect(screen.getByText(`Files body for ${PANE_A}`)).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Panel' }))
    })
    const option = screen.getByRole('option', { name: 'Diff', hidden: true })
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: 'mouse', button: 0 })
      fireEvent.mouseDown(option, { button: 0 })
      fireEvent.pointerUp(option, { pointerType: 'mouse', button: 0 })
      fireEvent.mouseUp(option, { button: 0 })
      fireEvent.click(option)
    })

    expect(screen.getByText(`Diff body for ${PANE_A}`)).toBeTruthy()
  })
})
