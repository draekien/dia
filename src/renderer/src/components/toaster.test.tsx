// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Toaster, toast } from './toaster'

const notifications = () => screen.getByRole('region', { name: 'Notifications' })

const shownTitles = () =>
  within(notifications())
    .queryAllByRole('heading')
    .map((title) => title.textContent)

describe('Toaster', () => {
  afterEach(cleanup)

  it('shows a toast added from outside React, with its title and description', async () => {
    render(<Toaster>{null}</Toaster>)

    act(() => {
      toast.add({ type: 'error', title: 'Could not save', description: 'The disk is full' })
    })

    const shown = await screen.findByRole('dialog', { name: 'Could not save' })
    expect(document.getElementById(shown.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'The disk is full'
    )
  })

  it('removes a toast when it is closed by the id add returned', async () => {
    render(<Toaster>{null}</Toaster>)
    let id = ''
    act(() => {
      id = toast.add({ title: 'Saved' })
    })
    await screen.findByRole('dialog', { name: 'Saved' })

    act(() => toast.close(id))

    await expect.poll(shownTitles).toEqual([])
  })
})
