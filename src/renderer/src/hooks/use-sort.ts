import { type Subscribable, useControllableStore, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

export type SortDirection = 'ascending' | 'descending'

/** The column a collection is sorted by, and in which direction. */
export type Sort = { column: string; direction: SortDirection }

/** Options for {@link useSort}. */
export type UseSortOptions = {
  /** Pass with `onSortChange` to control the sort. */
  sort?: Sort | null | undefined
  defaultSort?: Sort | null | undefined
  onSortChange?: ((sort: Sort) => void) | undefined
}

/**
 * What {@link useSort} returns: the same object on every render. `getSort` returns the sort at
 * the moment it is called, so call it in handlers; in render, read it through {@link useSortValue}
 * or {@link useSortHeader}, which render again when it changes.
 */
export type SortState = Subscribable & {
  /** The current sort, or `null` before the first `sortBy`. */
  getSort: () => Sort | null
  /** Sorts ascending by `column`, or flips the direction when `column` is already sorted ascending. */
  sortBy: (column: string) => void
}

/** One column's sort direction, and props for its header cell and for the button that sorts by it. */
export type SortHeader = {
  /** The column's direction while it is the sorted column, otherwise `null`. */
  direction: SortDirection | null
  /** For the header cell: `aria-sort` while it is the sorted column. */
  headerProps: { 'aria-sort'?: SortDirection }
  /** For the button that sorts by the column. */
  buttonProps: { onClick: () => void }
}

/** Holds which column a collection is sorted by. It never sorts the rows; sort them yourself. */
export function useSort({
  sort,
  defaultSort = null,
  onSortChange
}: UseSortOptions = {}): SortState {
  const store = useControllableStore<Sort | null>({
    value: sort,
    defaultValue: defaultSort,
    onChange: (next) => {
      if (next !== null) {
        onSortChange?.(next)
      }
    }
  })

  return React.useMemo(
    () => ({
      subscribe: store.subscribe,
      getSort: store.get,
      sortBy: (column) =>
        store.set((previous) => ({
          column,
          direction:
            previous?.column === column && previous.direction === 'ascending'
              ? 'descending'
              : 'ascending'
        }))
    }),
    [store]
  )
}

/** The current sort, rendering again when it changes; read it where the rows are ordered. */
export function useSortValue(sort: Pick<SortState, 'subscribe' | 'getSort'>): Sort | null {
  return useStoreValue(sort, sort.getSort)
}

/** `column`'s direction and header props, rendering again only when its direction changes. */
export function useSortHeader(sort: SortState, column: string): SortHeader {
  const direction = useStoreValue(sort, () => {
    const current = sort.getSort()
    return current?.column === column ? current.direction : null
  })
  return {
    direction,
    headerProps: direction === null ? {} : { 'aria-sort': direction },
    buttonProps: { onClick: () => sort.sortBy(column) }
  }
}
