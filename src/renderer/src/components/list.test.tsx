// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { type ListInstance, useList, useListRow } from '../hooks/use-list'
import { List, ListRow, ListRowAction, ListRowLink, ListRowName, ListRowSubject } from './list'

afterEach(cleanup)

function Row({
  list,
  value,
  children
}: {
  readonly list: ListInstance
  readonly value: string
  readonly children?: React.ReactNode
}) {
  const row = useListRow(list, value)
  return (
    <ListRow {...row.rowProps}>
      <ListRowLink {...row.linkProps} render={<div />} data-testid={value}>
        <ListRowSubject>
          <ListRowName>{value}</ListRowName>
        </ListRowSubject>
      </ListRowLink>
      {children}
    </ListRow>
  )
}

function Nested() {
  const outer = useList()
  const inner = useList()
  return (
    <List {...outer.getListProps()} aria-label="Outer">
      <Row list={outer} value="first">
        <List {...inner.getListProps()} aria-label="Inner">
          <Row list={inner} value="nested" />
        </List>
      </Row>
      <Row list={outer} value="second" />
    </List>
  )
}

function Actions() {
  const list = useList()
  return (
    <List {...list.getListProps()} aria-label="Plugins">
      <Row list={list} value="chat">
        <ListRowAction label="Reload">R</ListRowAction>
        <ListRowAction label="More actions">M</ListRowAction>
      </Row>
    </List>
  )
}

describe('List wired with useList', () => {
  it('moves ArrowDown to the next row of the same list, skipping rows of a list nested in a row', () => {
    render(<Nested />)
    const first = screen.getByTestId('first')
    first.focus()

    fireEvent.keyDown(first, { key: 'ArrowDown' })

    expect(document.activeElement).toBe(screen.getByTestId('second'))
  })

  describe('a row with two actions', () => {
    const action = (label: string) => screen.getByRole('button', { name: `${label} chat` })

    it('moves Tab from the first action to the second action of the same row', () => {
      render(<Actions />)
      action('Reload').focus()

      fireEvent.keyDown(action('Reload'), { key: 'Tab' })

      expect(document.activeElement).toBe(action('More actions'))
    })

    it('moves Shift+Tab from the second action back to the first', () => {
      render(<Actions />)
      action('More actions').focus()

      fireEvent.keyDown(action('More actions'), { key: 'Tab', shiftKey: true })

      expect(document.activeElement).toBe(action('Reload'))
    })

    it('leaves Tab on the last action to the browser when no peek is open', () => {
      render(<Actions />)
      action('More actions').focus()

      const notCancelled = fireEvent.keyDown(action('More actions'), { key: 'Tab' })

      expect([notCancelled, document.activeElement]).toEqual([true, action('More actions')])
    })
  })
})
