// @vitest-environment jsdom
import { atomRegistry, TooltipProvider } from '@dia/renderer-plugin'
import { RegistryContext } from '@effect/atom-react'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { recordBottomPanelsAvailable } from './bottom-panel-state'
import { HEADER_ACTIONS } from './header-actions'
import { recordPanelsAvailable } from './right-panel-state'

const PANE = '00000000-0000-4000-8000-000000000101'

const show = (paneId: string | undefined) => {
  act(() => {
    recordPanelsAvailable(true)
    recordBottomPanelsAvailable(true)
  })
  return render(
    <RegistryContext.Provider value={atomRegistry}>
      <TooltipProvider>
        {[...HEADER_ACTIONS]
          .sort((a, b) => a.order - b.order)
          .map(({ id, component: Action }) => (
            <Action key={id} paneId={paneId} />
          ))}
      </TooltipProvider>
    </RegistryContext.Provider>
  )
}

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  atomRegistry.reset()
})

describe('HEADER_ACTIONS', () => {
  it('shows width, session details, bottom panel and right panel in that order for a thread', () => {
    show(PANE)

    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
    ).toEqual(['Transcript width', 'Session details', 'Bottom panel', 'Right panel'])
  })

  it('shows no button while no thread is in view', () => {
    show(undefined)

    expect(screen.queryAllByRole('button')).toEqual([])
  })
})
