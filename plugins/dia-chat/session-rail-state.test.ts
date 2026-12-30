// @vitest-environment jsdom
import { atomRegistry } from '@dia/renderer-plugin'
import { RegistryContext } from '@effect/atom-react'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRailLayout, useRailRowShown } from './hooks/use-session-rail'
import {
  groupRailRows,
  hiddenRailAtom,
  type RailRowView,
  railLayout,
  railOpenAtom,
  railPeekAtom,
  railRowKey,
  railShownAtom,
  revealRailRow,
  setRailCategoryHidden,
  setRailRowHidden,
  showAllRail,
  toggleRail,
  unplacedRailRows
} from './session-rail-state'

const DEFAULT_COLUMN = 768
const CARD_SPACE = 320
const Body = () => null

const row = (plugin: string, id: string, category: string, order = 10): RailRowView => ({
  key: { plugin, id },
  id,
  order,
  category,
  name: id,
  component: Body
})
beforeEach(() => {
  localStorage.clear()
  atomRegistry.reset()
})
afterEach(() => atomRegistry.reset())

const recordFits = (fits: boolean) =>
  renderHook(() =>
    useRailLayout(fits ? DEFAULT_COLUMN + CARD_SPACE : DEFAULT_COLUMN, DEFAULT_COLUMN)
  )

describe('railLayout', () => {
  it('does not fit one px short of the column plus the card space', () => {
    expect(
      railLayout({ width: DEFAULT_COLUMN + CARD_SPACE - 1, columnMax: DEFAULT_COLUMN, open: true })
    ).toEqual({ fits: false, shiftLeft: 0 })
  })

  it('moves the column left by the card space minus its centred margin when there is just room', () => {
    const width = DEFAULT_COLUMN + CARD_SPACE
    const centredMargin = (width - DEFAULT_COLUMN) / 2
    expect(railLayout({ width, columnMax: DEFAULT_COLUMN, open: true })).toEqual({
      fits: true,
      shiftLeft: CARD_SPACE - centredMargin
    })
  })

  it('keeps the column centred once its margin is as wide as the card space', () => {
    expect(
      railLayout({ width: DEFAULT_COLUMN + 2 * CARD_SPACE, columnMax: DEFAULT_COLUMN, open: true })
    ).toEqual({ fits: true, shiftLeft: 0 })
  })

  it('keeps the column centred while the rail is off', () => {
    expect(
      railLayout({ width: DEFAULT_COLUMN + CARD_SPACE, columnMax: DEFAULT_COLUMN, open: false })
    ).toEqual({ fits: true, shiftLeft: 0 })
  })
})

describe('railRowKey', () => {
  it('joins the adding plugin and the row id with a dot, the form saved hidden rows use', () => {
    expect(railRowKey(row('dia-chat', 'context', 'Session'))).toBe('dia-chat.context')
  })
})

describe('groupRailRows', () => {
  it('puts rows whose categories differ only in case and surrounding spaces on one card', () => {
    const rows = [row('dia-chat', 'context', 'Session'), row('dia-cost', 'tokens', ' session ')]

    const categories = groupRailRows(rows)

    expect(categories.map((category) => category.rows.map(railRowKey))).toEqual([
      ['dia-chat.context', 'dia-cost.tokens']
    ])
  })

  it('titles a card as its first row spells the category, without surrounding spaces', () => {
    const rows = [row('dia-cost', 'tokens', ' session '), row('dia-chat', 'context', 'Session')]

    expect(groupRailRows(rows).map((category) => category.title)).toEqual(['session'])
  })

  it('orders cards by their first row in the order given', () => {
    const rows = [
      row('dia-chat', 'context', 'Session', 10),
      row('dia-chat', 'tasks', 'Tasks', 40),
      row('dia-cost', 'tokens', 'Session', 50)
    ]

    expect(groupRailRows(rows).map((category) => category.title)).toEqual(['Session', 'Tasks'])
  })

  it('leaves out a row whose category is empty or only spaces', () => {
    const rows = [row('dia-x', 'blank', '   '), row('dia-x', 'empty', '')]

    expect(groupRailRows(rows)).toEqual([])
  })

  it('returns no cards for no rows', () => {
    expect(groupRailRows([])).toEqual([])
  })
})

describe('unplacedRailRows', () => {
  it('returns exactly the rows whose category is blank', () => {
    const blank = row('dia-x', 'blank', ' ')
    const placed = row('dia-chat', 'context', 'Session')

    expect(unplacedRailRows([placed, blank])).toEqual([blank])
  })
})

describe('toggleRail', () => {
  it('turns the saved rail choice off while the cards fit', () => {
    recordFits(true)
    toggleRail()
    expect(atomRegistry.get(railOpenAtom)).toBe(false)
    expect(localStorage.getItem('dia.rail.open')).toBe('0')
  })

  it('shows the cards temporarily without changing the saved choice when they do not fit', () => {
    recordFits(false)
    atomRegistry.set(railOpenAtom, false)
    toggleRail()
    expect(atomRegistry.get(railShownAtom)).toBe(true)
    expect(atomRegistry.get(railOpenAtom)).toBe(false)
  })

  it('drops a temporary show when the cards start to fit', () => {
    const hook = renderHook(({ width }) => useRailLayout(width, DEFAULT_COLUMN), {
      initialProps: { width: DEFAULT_COLUMN }
    })
    toggleRail()
    hook.rerender({ width: DEFAULT_COLUMN + CARD_SPACE })
    hook.rerender({ width: DEFAULT_COLUMN })
    expect(atomRegistry.get(railPeekAtom)).toBe(false)
  })
})

describe('hidden rail parts', () => {
  const context = row('dia-chat', 'context', 'Session')

  it('saves a hidden row under its row key in dia.rail.hiddenParts', () => {
    setRailRowHidden(context, true)

    expect(JSON.parse(localStorage.getItem('dia.rail.hiddenParts') ?? '')).toEqual({
      categories: [],
      rows: ['dia-chat.context']
    })
  })

  it('saves a hidden card under its lower-case category key', () => {
    const [session] = groupRailRows([context])

    setRailCategoryHidden(session, true)

    expect(atomRegistry.get(hiddenRailAtom).categories).toEqual(['session'])
  })

  it('shows a hidden row again', () => {
    setRailRowHidden(context, true)
    setRailRowHidden(context, false)

    expect(atomRegistry.get(hiddenRailAtom).rows).toEqual([])
  })

  it('ignores the hidden cards saved under the old dia.rail.hidden key', () => {
    localStorage.setItem('dia.rail.hidden', JSON.stringify(['dia-chat.context']))

    expect(atomRegistry.get(hiddenRailAtom)).toEqual({ categories: [], rows: [] })
  })

  it('treats an unreadable saved value as nothing hidden', () => {
    localStorage.setItem('dia.rail.hiddenParts', '{not json')

    expect(atomRegistry.get(hiddenRailAtom)).toEqual({ categories: [], rows: [] })
  })

  it('shows every card and row again', () => {
    setRailRowHidden(context, true)
    setRailCategoryHidden(groupRailRows([context])[0], true)

    showAllRail()

    expect(atomRegistry.get(hiddenRailAtom)).toEqual({ categories: [], rows: [] })
  })

  it('reveals a row by unhiding it and its card and showing the cards over the transcript when they do not fit', () => {
    recordFits(false)
    setRailRowHidden(context, true)
    setRailCategoryHidden(groupRailRows([context])[0], true)

    revealRailRow(context)

    expect(atomRegistry.get(hiddenRailAtom)).toEqual({ categories: [], rows: [] })
    expect(atomRegistry.get(railShownAtom)).toBe(true)
  })
})

describe('useRailRowShown', () => {
  const context = row('dia-chat', 'context', 'Session')
  const shownOf = (view: RailRowView) =>
    renderHook(() => useRailRowShown(view), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(RegistryContext.Provider, { value: atomRegistry }, children)
    }).result.current
  const shownRail = () => {
    recordFits(true)
    atomRegistry.set(railOpenAtom, true)
  }

  it('is true while the rail shows and neither the row nor its card is hidden', () => {
    shownRail()

    expect(shownOf(context)).toBe(true)
  })

  it('is false while the row is hidden', () => {
    shownRail()
    setRailRowHidden(context, true)

    expect(shownOf(context)).toBe(false)
  })

  it("is false while the row's card is hidden, whatever case the card was hidden in", () => {
    shownRail()
    setRailCategoryHidden(groupRailRows([row('dia-cost', 'tokens', 'SESSION')])[0], true)

    expect(shownOf(context)).toBe(false)
  })

  it('is false while the rail is off', () => {
    recordFits(true)
    atomRegistry.set(railOpenAtom, false)

    expect(shownOf(context)).toBe(false)
  })
})
