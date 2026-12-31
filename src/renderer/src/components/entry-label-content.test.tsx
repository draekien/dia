// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EntryLabelContent } from './entry-label-content'

const key = { plugin: 'mine', id: 'sync' }

const renderInButton = (entry: Parameters<typeof EntryLabelContent>[0]['entry']) =>
  render(
    <button type="button">
      <EntryLabelContent at="test.list" entry={entry} />
    </button>
  )

afterEach(cleanup)

describe('EntryLabelContent', () => {
  it('draws the label of an entry without content', () => {
    renderInButton({ key, label: 'Sync' })

    expect(screen.getByRole('button', { name: 'Sync' }).textContent).toBe('Sync')
  })

  it('draws the content and names the control by the label alone', () => {
    renderInButton({ key, label: 'Sync', content: () => <b>3 changes</b> })

    expect(screen.getByText('3 changes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sync' })).toBeTruthy()
  })

  it('draws the label when the content throws', () => {
    renderInButton({
      key,
      label: 'Sync',
      content: () => {
        throw new Error('content broke')
      }
    })

    expect(screen.getByRole('button', { name: 'Sync' }).textContent).toBe('Sync')
  })
})
