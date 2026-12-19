// @vitest-environment jsdom

import type { RailRowView } from '@dia/renderer-plugin'
import { RegistryContext } from '@effect/atom-react'
import type { ContextUsage } from '@shared/domain/context-usage'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  hiddenRailAtom,
  railOpenAtom,
  railShownAtom,
  useRailLayout
} from '../../src/renderer/src/lib/session-rail'
import { appRegistry } from '../../src/renderer/src/lib/workspace-atoms'
import { ContextWarning } from './context-warning'

const COLUMN = 768
const RAIL_SPACE = 320

const contextRow: RailRowView = {
  key: { plugin: 'dia-chat', id: 'context' },
  id: 'context',
  order: 10,
  category: 'Session',
  name: 'Context',
  component: () => null
}

const usage: ContextUsage = { totalTokens: 176_000, maxTokens: 200_000 }

const railFits = () => renderHook(() => useRailLayout(COLUMN + RAIL_SPACE, COLUMN))

const showWarning = () =>
  render(
    <RegistryContext.Provider value={appRegistry}>
      <ContextWarning row={contextRow} usage={usage} compactFailed={false} />
    </RegistryContext.Provider>
  )

const warning = () => screen.queryByRole('button', { name: '88% context' })

beforeEach(() => {
  localStorage.clear()
  appRegistry.reset()
})
afterEach(() => {
  cleanup()
  appRegistry.reset()
})

describe('ContextWarning', () => {
  it('shows nothing while the Context row is on the rail', () => {
    railFits()
    appRegistry.set(railOpenAtom, true)

    showWarning()

    expect(warning()).toBeNull()
  })

  it('shows the share used while the Context row is hidden', () => {
    railFits()
    appRegistry.set(railOpenAtom, true)
    appRegistry.set(hiddenRailAtom, { categories: [], rows: ['dia-chat.context'] })

    showWarning()

    expect(warning()).not.toBeNull()
  })

  it('shows the share used while the Session card is hidden', () => {
    railFits()
    appRegistry.set(railOpenAtom, true)
    appRegistry.set(hiddenRailAtom, { categories: ['session'], rows: [] })

    showWarning()

    expect(warning()).not.toBeNull()
  })

  it('unhides the Context row and its card and opens the rail when clicked', () => {
    railFits()
    appRegistry.set(railOpenAtom, false)
    appRegistry.set(hiddenRailAtom, { categories: ['session'], rows: ['dia-chat.context'] })
    showWarning()

    fireEvent.click(screen.getByRole('button', { name: '88% context' }))

    expect([appRegistry.get(hiddenRailAtom), appRegistry.get(railShownAtom)]).toEqual([
      { categories: [], rows: [] },
      true
    ])
  })
})
