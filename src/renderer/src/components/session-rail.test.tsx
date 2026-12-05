// @vitest-environment jsdom
import { RegistryContext } from '@effect/atom-react'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type RailCardView, toggleRail, useRailLayout } from '../lib/session-rail'
import { appRegistry } from '../lib/workspace-atoms'
import { RailCardChecklist, RailToggle, SessionRail } from './session-rail'
import { TooltipProvider } from './ui/tooltip'

const COLUMN = 768
const CARD_SPACE = 320

const card = (id: string, order: number, title: string): RailCardView => ({
  key: { plugin: 'chat', id },
  id,
  order,
  title,
  component: ({ paneId }) => <p>{`${title} body for ${paneId}`}</p>
})

const CARDS = [card('context', 10, 'Context'), card('task-list', 20, 'Task list')]

const fitCards = (fits: boolean) =>
  renderHook(() => useRailLayout(fits ? COLUMN + CARD_SPACE : COLUMN, COLUMN))

const showRail = () =>
  render(
    <RegistryContext.Provider value={appRegistry}>
      <TooltipProvider>
        <RailToggle />
        <SessionRail paneId="pane-1" cards={CARDS} />
        <p>transcript</p>
      </TooltipProvider>
    </RegistryContext.Provider>
  )

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  localStorage.clear()
  appRegistry.reset()
})
afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  vi.unstubAllGlobals()
  appRegistry.reset()
})

describe('SessionRail', () => {
  it('shows every card body for the pane, in the order given', () => {
    fitCards(true)
    showRail()
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Context',
      'Task list'
    ])
    expect(screen.getByText('Context body for pane-1')).toBeTruthy()
  })

  it('leaves the body wrapper of a card with nothing to show empty', () => {
    fitCards(true)
    render(
      <RegistryContext.Provider value={appRegistry}>
        <TooltipProvider>
          <SessionRail
            paneId="pane-1"
            cards={[...CARDS, { ...card('usage', 30, 'Usage'), component: () => null }]}
          />
        </TooltipProvider>
      </RegistryContext.Provider>
    )
    const body = (title: string) =>
      screen.getByRole('region', { name: title }).querySelector('[data-rail-card-body]')

    expect(body('Usage')?.childNodes).toHaveLength(0)
    expect(body('Context')?.textContent).toBe('Context body for pane-1')
  })

  it('shows no card menu on a card', () => {
    fitCards(true)
    showRail()
    expect(screen.queryByRole('button', { name: /card options/ })).toBeNull()
  })

  it('offers to show every card once all are hidden', () => {
    localStorage.setItem('dia.rail.hidden', JSON.stringify(['chat.context', 'chat.task-list']))
    fitCards(true)
    showRail()
    fireEvent.click(screen.getByRole('button', { name: 'Show cards' }))
    expect(screen.getAllByRole('heading')).toHaveLength(2)
  })

  it('renders nothing while the cards do not fit and are not shown temporarily', () => {
    fitCards(false)
    showRail()
    expect(screen.queryByRole('complementary', { name: 'Session details' })).toBeNull()
  })

  it('closes temporarily shown cards when the pointer goes down outside them', () => {
    fitCards(false)
    toggleRail()
    showRail()
    expect(screen.getByRole('complementary', { name: 'Session details' })).toBeTruthy()

    fireEvent.pointerDown(screen.getByText('transcript'))

    expect(screen.queryByRole('complementary', { name: 'Session details' })).toBeNull()
  })

  it('closes temporarily shown cards on Escape', () => {
    fitCards(false)
    toggleRail()
    showRail()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('complementary', { name: 'Session details' })).toBeNull()
  })
})

describe('RailCardChecklist', () => {
  const showRailWithChecklist = () =>
    render(
      <RegistryContext.Provider value={appRegistry}>
        <TooltipProvider>
          <RailCardChecklist cards={CARDS} />
          <SessionRail paneId="pane-1" cards={CARDS} />
        </TooltipProvider>
      </RegistryContext.Provider>
    )

  it('checks every card the rail shows', () => {
    localStorage.setItem('dia.rail.hidden', JSON.stringify(['chat.task-list']))
    fitCards(true)
    showRailWithChecklist()
    expect(screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-checked'))).toEqual([
      'true',
      'false'
    ])
  })

  it('hides an unchecked card on the rail', () => {
    fitCards(true)
    showRailWithChecklist()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Context' }))
    expect(screen.queryByText('Context body for pane-1')).toBeNull()
    expect(screen.getByText('Task list body for pane-1')).toBeTruthy()
  })

  it('shows a checked card on the rail again', () => {
    localStorage.setItem('dia.rail.hidden', JSON.stringify(['chat.context']))
    fitCards(true)
    showRailWithChecklist()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Context' }))
    expect(screen.getByText('Context body for pane-1')).toBeTruthy()
  })
})
