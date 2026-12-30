// @vitest-environment jsdom
import { atomRegistry } from '@dia/renderer-plugin'
import { RegistryContext } from '@effect/atom-react'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useRightPanel } from './hooks/use-right-panel'
import {
  drawnRightPanelWidth,
  fitRightPanelWidth,
  RIGHT_PANEL_DEFAULT_SHARE,
  RIGHT_PANEL_MIN_WIDTH,
  type RightPanelView,
  resetRightPanelWidth,
  resizeRightPanel,
  shownPanel,
  TRANSCRIPT_MIN_WIDTH
} from './right-panel-state'

const panel = (plugin: string, id: string): RightPanelView => ({
  key: { plugin, id },
  id,
  order: 0,
  title: id,
  component: () => null
})

const FILES = panel('example', 'files')
const DIFF = panel('git', 'diff')

describe('shownPanel', () => {
  it('shows the panel whose key the tab selected', () => {
    expect(shownPanel([FILES, DIFF], 'git.diff')).toBe(DIFF)
  })

  it('shows the first panel when the tab selected none', () => {
    expect(shownPanel([FILES, DIFF], undefined)).toBe(FILES)
  })

  it('shows the first panel when the selected panel is gone', () => {
    expect(shownPanel([FILES], 'git.diff')).toBe(FILES)
  })

  it('shows nothing when there is no panel', () => {
    expect(shownPanel([], 'example.files')).toBeUndefined()
  })
})

describe('fitRightPanelWidth', () => {
  const PANE = 1200

  it('keeps a width that leaves the transcript its minimum', () => {
    expect(fitRightPanelWidth(500, PANE)).toBe(500)
  })

  it('stops widening where the transcript would go below its minimum', () => {
    expect(fitRightPanelWidth(1000, PANE)).toBe(PANE - TRANSCRIPT_MIN_WIDTH)
  })

  it('stops narrowing at the panel minimum', () => {
    expect(fitRightPanelWidth(100, PANE)).toBe(RIGHT_PANEL_MIN_WIDTH)
  })
})

describe('drawnRightPanelWidth', () => {
  it('draws the share of the pane when it fits', () => {
    expect(drawnRightPanelWidth(0.4, 1500)).toBe(600)
  })

  it('draws no wider than leaves the transcript its minimum', () => {
    expect(drawnRightPanelWidth(0.6, 700)).toBe(700 - TRANSCRIPT_MIN_WIDTH)
  })

  it('draws at the panel minimum in a pane too narrow for both minimums', () => {
    expect(drawnRightPanelWidth(RIGHT_PANEL_DEFAULT_SHARE, 560)).toBe(RIGHT_PANEL_MIN_WIDTH)
  })
})

describe('resizeRightPanel', () => {
  const PANE_ID = 'pane-a'
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <RegistryContext.Provider value={atomRegistry}>{children}</RegistryContext.Provider>
  )
  const share = () => renderHook(() => useRightPanel(PANE_ID), { wrapper }).result.current.share

  afterEach(() => atomRegistry.reset())

  it('starts every tab at the default share', () => {
    expect(share()).toBe(RIGHT_PANEL_DEFAULT_SHARE)
  })

  it('stores the width as its share of the pane', () => {
    act(() => resizeRightPanel(PANE_ID, 600, 1500))
    expect(share()).toBe(600 / 1500)
  })

  it('stores the fitted width when asked for more than the pane allows', () => {
    act(() => resizeRightPanel(PANE_ID, 1400, 1500))
    expect(share()).toBe((1500 - TRANSCRIPT_MIN_WIDTH) / 1500)
  })

  it('keeps the share when the width is within half a pixel of the drawn width', () => {
    act(() => resizeRightPanel(PANE_ID, 1200 / 3 + 0.3, 1200))
    expect(share()).toBe(RIGHT_PANEL_DEFAULT_SHARE)
  })

  it('keeps the share while the pane pins the region at its minimum', () => {
    act(() => resizeRightPanel(PANE_ID, 300, 560))
    expect(share()).toBe(RIGHT_PANEL_DEFAULT_SHARE)
  })

  it('keeps the share when the pane has no width', () => {
    act(() => resizeRightPanel(PANE_ID, 600, 0))
    expect(share()).toBe(RIGHT_PANEL_DEFAULT_SHARE)
  })

  it('returns to the default share on reset', () => {
    act(() => resizeRightPanel(PANE_ID, 600, 1500))
    act(() => resetRightPanelWidth(PANE_ID))
    expect(share()).toBe(RIGHT_PANEL_DEFAULT_SHARE)
  })
})
