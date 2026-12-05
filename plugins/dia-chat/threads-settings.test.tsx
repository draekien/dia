// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThreadsSettingsPage } from './threads-settings'

const lists = vi.hoisted(() => ({ entries: {} as Record<string, Array<unknown>> }))

vi.mock('@dia/renderer-plugin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dia/renderer-plugin')>()),
  useList: (slot: { readonly name: string }) => lists.entries[slot.name] ?? []
}))

afterEach(cleanup)

describe('ThreadsSettingsPage', () => {
  it('draws each section another plugin adds, after Session details', () => {
    lists.entries = {
      'chat.threadsSettingsSections': [
        {
          id: 'new-threads',
          order: 10,
          key: { plugin: 'sample-plugin', id: 'new-threads' },
          component: () => <h3>New threads</h3>
        }
      ]
    }

    render(<ThreadsSettingsPage />)

    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Session details',
      'New threads'
    ])
  })
})
