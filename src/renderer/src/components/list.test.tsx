// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { List, ListRow, ListRowAction, ListRowLink, ListRowName, ListRowSubject } from './list'

afterEach(cleanup)

function Row({ value, children }: { readonly value: string; readonly children?: React.ReactNode }) {
  return (
    <ListRow value={value}>
      <ListRowLink render={<div />} data-testid={value}>
        <ListRowSubject>
          <ListRowName>{value}</ListRowName>
        </ListRowSubject>
      </ListRowLink>
      {children}
    </ListRow>
  )
}

describe('List', () => {
  it('moves ArrowDown to the next row of the same list, skipping rows of a list nested in a row', () => {
    render(
      <List aria-label="Outer">
        <Row value="first">
          <List aria-label="Inner">
            <Row value="nested" />
          </List>
        </Row>
        <Row value="second" />
      </List>
    )
    const first = screen.getByTestId('first')
    first.focus()

    fireEvent.keyDown(first, { key: 'ArrowDown' })

    expect(document.activeElement).toBe(screen.getByTestId('second'))
  })

  describe('a row with two actions', () => {
    const renderActions = () =>
      render(
        <List aria-label="Plugins">
          <Row value="chat">
            <ListRowAction label="Reload">R</ListRowAction>
            <ListRowAction label="More actions">M</ListRowAction>
          </Row>
        </List>
      )

    it('moves Tab from the first action to the second action of the same row', () => {
      renderActions()
      const reload = screen.getByRole('button', { name: 'Reload chat' })
      reload.focus()

      fireEvent.keyDown(reload, { key: 'Tab' })

      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More actions chat' }))
    })

    it('moves Shift+Tab from the second action back to the first', () => {
      renderActions()
      const more = screen.getByRole('button', { name: 'More actions chat' })
      more.focus()

      fireEvent.keyDown(more, { key: 'Tab', shiftKey: true })

      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reload chat' }))
    })

    it('leaves Tab on the last action to the browser when no peek is open', () => {
      renderActions()
      const more = screen.getByRole('button', { name: 'More actions chat' })
      more.focus()

      const notCancelled = fireEvent.keyDown(more, { key: 'Tab' })

      expect([notCancelled, document.activeElement]).toEqual([true, more])
    })
  })
})
