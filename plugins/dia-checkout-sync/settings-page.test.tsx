// @vitest-environment jsdom
import { followHost } from '@dia/renderer-plugin'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CheckoutSyncStatus, FollowCheckoutSync, SyncEvery } from './calls'
import { CheckoutSyncSettingsPage } from './settings-page'

const encodeStatus = Schema.encodeSync(Schema.toCodecJson(FollowCheckoutSync.successSchema.success))

const EVERY_15: CheckoutSyncStatus = { schedule: SyncEvery.make({ minutes: 15 }), projects: [] }

const installHost = (status: CheckoutSyncStatus | undefined) => {
  const call = vi.fn(async () => ({ _tag: 'Success', value: null }))
  const subscribe = (
    _plugin: string,
    tag: string,
    _payload: unknown,
    onValue: (value: unknown) => void
  ) => {
    if (tag === 'FollowCheckoutSync' && status !== undefined)
      queueMicrotask(() => onValue(encodeStatus(status)))
    return () => {}
  }
  Object.assign(window, {
    dia: { plugins: { call, subscribe, onStatusChanged: () => () => {} } }
  })
  return call
}

const showPage = () =>
  render(
    <CheckoutSyncSettingsPage
      statusAtom={Atom.make(followHost({ name: 'dia-checkout-sync' }, FollowCheckoutSync, {}))}
    />
  )

const savedSettings = (call: ReturnType<typeof installHost>) =>
  call.mock.calls
    .map((args: ReadonlyArray<unknown>) => args)
    .filter(([, tag]) => tag === 'SaveCheckoutSyncSettings')
    .map(([, , payload]) => payload)

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('CheckoutSyncSettingsPage', () => {
  it('shows the saved schedule', async () => {
    installHost(EVERY_15)
    showPage()

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Sync with origin' }).textContent).toContain(
        'Every 15 minutes'
      )
    )
  })

  it('saves the schedule the user chooses', async () => {
    const call = installHost(EVERY_15)
    showPage()
    const select = screen.getByRole('combobox', { name: 'Sync with origin' })
    await waitFor(() => expect(select.textContent).toContain('Every 15 minutes'))

    fireEvent.click(select)
    const off = await screen.findByRole('option', { name: 'Off' })
    fireEvent.pointerDown(off)
    fireEvent.pointerUp(off)
    fireEvent.click(off)

    await waitFor(() =>
      expect(savedSettings(call)).toEqual([{ settings: { schedule: { _tag: 'SyncOff' } } }])
    )
  })

  it('disables the select until the host reports the saved schedule', async () => {
    installHost(undefined)
    showPage()

    const select = screen.getByRole('combobox', { name: 'Sync with origin' })

    expect(select.hasAttribute('data-disabled') || select.hasAttribute('disabled')).toBe(true)
  })
})
