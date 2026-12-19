// @vitest-environment jsdom

import type { PluginServices, PluginSetup } from '@dia/plugin'
import { addEntry, declareList } from '@dia/renderer-plugin'
import { RailRowsSlot } from '@dia-plugin/dia-chat/slots'
import { act, cleanup, renderHook } from '@testing-library/react'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../../../src/renderer/src/lib/renderer-registry.fake'
import { useRailCategoriesReport } from './use-rail-categories-report'

const state = vi.hoisted(() => ({
  reports: [] as Array<{ target: unknown; tag: string; payload: unknown }>,
  statusListeners: [] as Array<(event: { readonly name: string }) => void>
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  callHost: (target: unknown, rpc: { _tag: string }, payload: unknown) =>
    Effect.sync(() => {
      state.reports.push({ target, tag: rpc._tag, payload })
    })
}))

const Nothing = () => null

const chat: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* declareList(ctx, RailRowsSlot)
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'context',
      order: 10,
      category: 'Session',
      name: 'Context',
      component: Nothing
    })
  })

const cost: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'tokens',
      order: 20,
      category: ' session ',
      name: 'Tokens',
      component: Nothing
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'plan-limits',
      order: 50,
      category: 'Plan limits',
      name: 'Plan limits',
      component: Nothing
    })
    yield* addEntry(ctx, RailRowsSlot, {
      id: 'stray',
      order: 5,
      category: '  ',
      name: 'Stray',
      component: Nothing
    })
  })

const SESSION_AND_PLAN_LIMITS = {
  categories: [
    {
      title: 'Session',
      rows: [
        { plugin: 'dia-chat', id: 'context', name: 'Context', order: 10 },
        { plugin: 'dia-cost', id: 'tokens', name: 'Tokens', order: 20 }
      ]
    },
    {
      title: 'Plan limits',
      rows: [{ plugin: 'dia-cost', id: 'plan-limits', name: 'Plan limits', order: 50 }]
    }
  ]
}

const reportedStatusChange = (name: string) =>
  act(() => {
    for (const listener of state.statusListeners) listener({ name })
  })

beforeEach(async () => {
  state.reports = []
  state.statusListeners = []
  vi.stubGlobal('dia', {
    plugins: {
      onStatusChanged: (listener: (event: { readonly name: string }) => void) => {
        state.statusListeners.push(listener)
        return () => {}
      }
    }
  })
  await startRendererRegistry({ 'dia-chat': chat, 'dia-cost': cost })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useRailCategoriesReport', () => {
  it('reports the rows grouped into categories, leaving out a row with no category', async () => {
    renderHook(() => useRailCategoriesReport())

    await vi.waitFor(() => expect(state.reports.length).toBeGreaterThan(0))
    expect(state.reports.at(-1)).toEqual({
      target: 'dia-chat',
      tag: 'ReportRailCategories',
      payload: SESSION_AND_PLAN_LIMITS
    })
  })

  it('reports again after dia-chat changes status, so a reloaded host entry has the categories', async () => {
    renderHook(() => useRailCategoriesReport())
    await vi.waitFor(() => expect(state.reports.length).toBeGreaterThan(0))
    const before = state.reports.length

    await reportedStatusChange('dia-chat')

    await vi.waitFor(() => expect(state.reports.length).toBe(before + 1))
  })

  it('does not report again when another plugin changes status', async () => {
    renderHook(() => useRailCategoriesReport())
    await vi.waitFor(() => expect(state.reports.length).toBeGreaterThan(0))
    const before = state.reports.length

    await reportedStatusChange('dia-git')

    expect(state.reports.length).toBe(before)
  })
})
