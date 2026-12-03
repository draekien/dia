// @vitest-environment jsdom
import { RegistryContext } from '@effect/atom-react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  openRightPanel,
  selectRightPanel,
  toggleRightPanel,
  useRightPanelShows
} from './right-panel'
import { appRegistry } from './workspace-atoms'

afterEach(cleanup)

const SUBAGENTS = { plugin: 'dia-chat', id: 'subagents' }

let nextPane = 0

const watch = () => {
  const paneId = `pane-shows-${nextPane++}`
  const hook = renderHook(() => useRightPanelShows(paneId, SUBAGENTS), {
    wrapper: ({ children }) => (
      <RegistryContext.Provider value={appRegistry}>{children}</RegistryContext.Provider>
    )
  })
  return { paneId, shows: () => hook.result.current }
}

describe('useRightPanelShows', () => {
  it('is false while the right panel is closed', () => {
    expect(watch().shows()).toBe(false)
  })

  it('is true once the panel is opened on that panel', () => {
    const { paneId, shows } = watch()
    act(() => openRightPanel(paneId, SUBAGENTS))
    expect(shows()).toBe(true)
  })

  it('is false when the open panel switches to another panel', () => {
    const { paneId, shows } = watch()
    act(() => openRightPanel(paneId, SUBAGENTS))
    act(() => selectRightPanel(paneId, 'dia-chat.changes'))
    expect(shows()).toBe(false)
  })

  it('is false once the right panel is closed again', () => {
    const { paneId, shows } = watch()
    act(() => openRightPanel(paneId, SUBAGENTS))
    act(() => toggleRightPanel(paneId))
    expect(shows()).toBe(false)
  })

  it('is false when the region is open with no panel chosen', () => {
    const { paneId, shows } = watch()
    act(() => toggleRightPanel(paneId))
    expect(shows()).toBe(false)
  })
})
