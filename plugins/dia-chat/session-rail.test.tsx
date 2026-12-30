// @vitest-environment jsdom
import { atomRegistry, FactLine, TooltipProvider } from '@dia/renderer-plugin'
import { RegistryContext } from '@effect/atom-react'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRailLayout } from './hooks/use-session-rail'
import { RailChecklist, RailToggle, SessionRail } from './session-rail'
import { type RailRowView, toggleRail } from './session-rail-state'

const COLUMN = 768
const CARD_SPACE = 320

const row = (
  plugin: string,
  id: string,
  order: number,
  category: string,
  component?: ComponentType<{ readonly paneId: string }>
): RailRowView => ({
  key: { plugin, id },
  id,
  order,
  category,
  name: `${id} row`,
  component:
    component ?? (({ paneId }) => <FactLine label={id}>{`${id} value for ${paneId}`}</FactLine>)
})

const ROWS = [
  row('dia-chat', 'context', 10, 'Session'),
  row('dia-cost', 'tokens', 20, 'session'),
  row('dia-chat', 'tasks', 40, 'Tasks')
]

const fitCards = (fits: boolean) =>
  renderHook(() => useRailLayout(fits ? COLUMN + CARD_SPACE : COLUMN, COLUMN))

const showRail = (rows: ReadonlyArray<RailRowView> = ROWS) =>
  render(
    <RegistryContext.Provider value={atomRegistry}>
      <TooltipProvider>
        <RailToggle />
        <SessionRail paneId="pane-1" rows={rows} />
        <p>transcript</p>
      </TooltipProvider>
    </RegistryContext.Provider>
  )

const cardTitles = () =>
  screen
    .queryAllByRole('region')
    .map((card) => within(card).getByRole('heading', { level: 3 }).textContent)

const hide = (parts: { categories?: Array<string>; rows?: Array<string> }) =>
  localStorage.setItem(
    'dia.rail.hiddenParts',
    JSON.stringify({ categories: parts.categories ?? [], rows: parts.rows ?? [] })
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
  atomRegistry.reset()
})
afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  vi.unstubAllGlobals()
  atomRegistry.reset()
})

const Throws = () => {
  throw new Error('row broke')
}

describe('SessionRail', () => {
  it('draws one card per category, titled as its first row spells it, in first-row order', () => {
    fitCards(true)
    showRail()

    expect(cardTitles()).toEqual(['Session', 'Tasks'])
  })

  it('draws the facts of rows from two plugins that share a category on one card', () => {
    fitCards(true)
    showRail()

    const session = screen.getByRole('region', { name: 'Session' })
    expect(within(session).getByText('context value for pane-1')).toBeTruthy()
    expect(within(session).getByText('tokens value for pane-1')).toBeTruthy()
  })

  it('leaves the facts list of a card empty when all its rows render nothing', () => {
    fitCards(true)
    showRail([row('dia-chat', 'background', 30, 'Session', () => null)])

    const session = screen.getByRole('region', { name: 'Session' })
    expect(session.querySelector('[data-slot="card-facts"]')?.childElementCount).toBe(0)
  })

  it('leaves out a hidden row and keeps the rest of its card', () => {
    hide({ rows: ['dia-cost.tokens'] })
    fitCards(true)
    showRail()

    expect(screen.queryByText('tokens value for pane-1')).toBeNull()
    expect(screen.getByText('context value for pane-1')).toBeTruthy()
  })

  it('leaves out a hidden card', () => {
    hide({ categories: ['session'] })
    fitCards(true)
    showRail()

    expect(cardTitles()).toEqual(['Tasks'])
  })

  it('offers to show every card once every row is hidden', () => {
    hide({ rows: ['dia-chat.context', 'dia-cost.tokens', 'dia-chat.tasks'] })
    fitCards(true)
    showRail()

    fireEvent.click(screen.getByRole('button', { name: 'Show cards' }))

    expect(cardTitles()).toEqual(['Session', 'Tasks'])
  })

  it('renders nothing when every row names a blank category', () => {
    fitCards(true)
    showRail([row('dia-x', 'blank', 10, '  ')])

    expect(screen.queryByRole('complementary', { name: 'Session details' })).toBeNull()
  })

  it('shows a row that throws as a failure inside its card, keeping the other rows', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fitCards(true)
    showRail([
      row('dia-chat', 'context', 10, 'Session'),
      row('dia-cost', 'tokens', 20, 'Session', Throws)
    ])

    const session = screen.getByRole('region', { name: 'Session' })
    expect(within(session).getByRole('button', { name: /try again/i })).toBeTruthy()
    expect(within(session).getByText('context value for pane-1')).toBeTruthy()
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

describe('FactLine', () => {
  it('gives a fact its full text on hover through title', () => {
    fitCards(true)
    const long = 'Implement the session rail rows grouped by category'
    showRail([
      row('dia-chat', 'tasks', 40, 'Tasks', () => (
        <FactLine label="Now" title={long}>
          {long}
        </FactLine>
      ))
    ])

    expect(screen.getByText(long).closest('[title]')?.getAttribute('title')).toBe(long)
  })
})

describe('RailChecklist', () => {
  const showRailWithChecklist = () =>
    render(
      <RegistryContext.Provider value={atomRegistry}>
        <TooltipProvider>
          <RailChecklist rows={ROWS} />
          <SessionRail paneId="pane-1" rows={ROWS} />
        </TooltipProvider>
      </RegistryContext.Provider>
    )

  it('lists each card in rail order, followed by its rows when it has two or more', () => {
    fitCards(true)
    showRailWithChecklist()

    expect(screen.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual(
      ['Session', 'context row', 'tokens row', 'Tasks']
    )
  })

  it('hides a card with one row when its checkbox is unchecked', () => {
    fitCards(true)
    showRailWithChecklist()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tasks' }))

    expect(cardTitles()).toEqual(['Session'])
  })

  it('shows a card with one row again when its row was hidden and its checkbox is checked', () => {
    hide({ rows: ['dia-chat.tasks'] })
    fitCards(true)
    showRailWithChecklist()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Tasks' }))

    expect(cardTitles()).toEqual(['Session', 'Tasks'])
  })

  it('hides a row on the rail when its checkbox is unchecked', () => {
    fitCards(true)
    showRailWithChecklist()

    fireEvent.click(screen.getByRole('checkbox', { name: 'tokens row' }))

    expect(screen.queryByText('tokens value for pane-1')).toBeNull()
    expect(screen.getByText('context value for pane-1')).toBeTruthy()
  })

  it('hides a card on the rail when its checkbox is unchecked', () => {
    fitCards(true)
    showRailWithChecklist()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Session' }))

    expect(cardTitles()).toEqual(['Tasks'])
  })

  it("disables a row's checkbox while its card is unchecked", () => {
    hide({ categories: ['session'] })
    fitCards(true)
    showRailWithChecklist()

    expect(
      screen.getByRole('checkbox', { name: 'context row' }).getAttribute('aria-disabled')
    ).toBe('true')
  })

  it('shows a hidden row on the rail again when its checkbox is checked', () => {
    hide({ rows: ['dia-chat.context'] })
    fitCards(true)
    showRailWithChecklist()

    fireEvent.click(screen.getByRole('checkbox', { name: 'context row' }))

    expect(screen.getByText('context value for pane-1')).toBeTruthy()
  })
})
