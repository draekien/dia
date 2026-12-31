// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRendererRegistry } from '../lib/renderer-registry.fake'
import { fillSlot } from '../lib/slots'
import { PluginFailed, PluginFailedActionsSlot } from './plugin-failed'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const BrokenAction = (): never => {
  throw new Error('the action is broken')
}

describe('PluginFailed', () => {
  it('names the plugin and offers only Try again while no plugin adds an action', async () => {
    await startRendererRegistry({})
    const onRetry = vi.fn()
    render(<PluginFailed plugin="meta" error={new Error('state is missing')} onRetry={onRetry} />)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect([
      screen.getByText('The meta plugin failed to show this').textContent,
      screen.getAllByRole('button').map((button) => button.textContent),
      onRetry.mock.calls.length
    ]).toEqual(['The meta plugin failed to show this', ['Try again'], 1])
  })

  it('leaves out an action that throws, rather than drawing a second card for it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await startRendererRegistry({
      broken: (ctx) => fillSlot(ctx, PluginFailedActionsSlot, BrokenAction)
    })

    render(<PluginFailed plugin="meta" error={new Error('boom')} onRetry={() => {}} />)

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Try again'])
  })
})
