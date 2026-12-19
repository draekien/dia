import { mergeProps } from '@base-ui/react/merge-props'
import { Tooltip } from '@base-ui/react/tooltip'
import { useRender } from '@base-ui/react/use-render'
import { Checkbox, type CheckboxProps } from '@renderer/components/checkbox'
import { cn } from '@renderer/lib/cn'
import * as React from 'react'

/** The order of a sorted column. */
export type TableSortDirection = 'ascending' | 'descending'

/** The one sorted column, named by the `column` of its `TableHead`. */
export type TableSort = { column: string; direction: TableSortDirection }

type RowTarget =
  | { kind: 'record'; value: string }
  | { kind: 'group'; value: string; values: ReadonlyArray<string> }

/** The state and actions `useTable` returns. */
export type TableValue = {
  isInteractive: boolean
  isSortable: boolean
  isSelectable: boolean
  sort: TableSort | null
  activeValue: string | null
  peekValue: string | null
  selectedValues: ReadonlyArray<string>
  expandedValues: ReadonlyArray<string>
  onSort: (column: string) => void
  onRowFocus: (value: string) => void
  onRowKeyDown: (event: React.KeyboardEvent<HTMLTableRowElement>, row: RowTarget) => void
  onToggleSelected: (values: ReadonlyArray<string>) => void
  onToggleExpanded: (value: string) => void
}

type TableState = TableValue & {
  selected: ReadonlySet<string>
  expanded: ReadonlySet<string>
}

type TableStore = {
  getState: () => TableState
  setState: (state: TableState) => void
  subscribe: (listener: () => void) => () => void
}

type TableActions = Pick<
  TableValue,
  'onSort' | 'onRowFocus' | 'onRowKeyDown' | 'onToggleSelected' | 'onToggleExpanded'
>

type TableConfig = {
  isInteractive: boolean
  isSortable: boolean
  isSelectable: boolean
  store: TableStore
  registerRow: (value: string) => () => void
}

function createTableStore(initial: TableState): TableStore {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    setState: (next) => {
      state = next
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

const TableConfigContext = React.createContext<TableConfig | null>(null)

const rowSelector = 'tbody > tr[data-value]'

const linkSelector = '[data-slot="table-row-link"]'

const selectSelector = '[data-slot="table-row-select"]'

/** Props for {@link Table}. */
export type TableProps = useRender.ComponentProps<'table'> & {
  /** Pass with `onSortChange` to control the sort. */
  sort?: TableSort | null
  defaultSort?: TableSort | null
  /** Called when a sortable `TableHead` is pressed. The table never sorts rows; sort them yourself. */
  onSortChange?: (sort: TableSort) => void
  /** Pass with `onExpandedValuesChange` to control expansion. */
  expandedValues?: ReadonlyArray<string>
  defaultExpandedValues?: ReadonlyArray<string>
  /** Called when → ← Enter Space or a `TableRowExpand` changes the expanded rows. */
  onExpandedValuesChange?: (values: ReadonlyArray<string>) => void
  /** Pass with `onSelectedValuesChange` to control selection. */
  selectedValues?: ReadonlyArray<string>
  defaultSelectedValues?: ReadonlyArray<string>
  /** Called when X, Shift+Space, a row checkbox or Esc changes the selection. */
  onSelectedValuesChange?: (values: ReadonlyArray<string>) => void
  /** Pass with `onPeekValueChange` to control peek. The table renders no peek; render it yourself. */
  peekValue?: string | null
  defaultPeekValue?: string | null
  /** Called when Space toggles peek, Esc closes it, or peek follows focus to another row. */
  onPeekValueChange?: (value: string | null) => void
}

function useControllable<TValue>(
  controlled: TValue | undefined,
  defaultValue: TValue,
  onChange: ((value: TValue) => void) | undefined
) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue)
  const isControlled = controlled !== undefined
  const value = isControlled ? controlled : uncontrolled
  function setValue(next: TValue) {
    if (!isControlled) {
      setUncontrolled(next)
    }
    onChange?.(next)
  }
  return [value, setValue] as const
}

const useIsoLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

function isSet(...props: ReadonlyArray<unknown>): boolean {
  return props.some((prop) => prop !== undefined)
}

function bodyRows(root: HTMLElement | null): ReadonlyArray<HTMLTableRowElement> {
  return root === null ? [] : Array.from(root.querySelectorAll<HTMLTableRowElement>(rowSelector))
}

function rowLevel(row: HTMLElement): number {
  return Number(row.getAttribute('aria-level') ?? '1')
}

function parentRow(
  rows: ReadonlyArray<HTMLTableRowElement>,
  row: HTMLTableRowElement
): HTMLTableRowElement | undefined {
  const level = rowLevel(row)
  return rows
    .slice(0, rows.indexOf(row))
    .reverse()
    .find((other) => rowLevel(other) < level)
}

function recordRow(
  rows: ReadonlyArray<HTMLTableRowElement>,
  row: HTMLTableRowElement | undefined
): HTMLTableRowElement | undefined {
  if (row === undefined || row.dataset.slot === 'table-group-row') {
    return undefined
  }
  return row.querySelector(linkSelector) === null ? recordRow(rows, parentRow(rows, row)) : row
}

function recordLink(
  rows: ReadonlyArray<HTMLTableRowElement>,
  row: HTMLTableRowElement
): HTMLElement | undefined {
  return recordRow(rows, row)?.querySelector<HTMLElement>(linkSelector) ?? undefined
}

function headerButtons(element: HTMLElement): ReadonlyArray<HTMLButtonElement> {
  const head = element.closest('table')?.tHead
  if (head === null || head === undefined) {
    return []
  }
  return Array.from(head.querySelectorAll('button')).filter(
    (button) => typeof button.checkVisibility !== 'function' || button.checkVisibility()
  )
}

/**
 * A table for comparing values down a column, in place of shadcn/ui's `Table`.
 *
 * Pass any of `sort`, `expandedValues`, `selectedValues` or `peekValue`, or their `default` and
 * `on…Change` props, and the table becomes a treegrid with one tab stop on its rows: give each
 * body `TableRow` a `value`. ↑ ↓ Home End move between rows; → expands a row, then moves into
 * it; ← collapses it, then moves to its parent; ↑ from the first row moves to the sorted header,
 * ← → move between headers and ↓ returns to the rows; while the body has no row to focus, each
 * sortable header is a tab stop. Enter opens the row's `TableRowLink` and
 * toggles a group; Space peeks the row when the table sets a peek prop, and toggles a group; on a
 * row without a link both act on its parent. X and Shift+Space toggle selection on a row with a `TableRowSelect`; Esc closes
 * peek, then clears the selection. The table sorts, groups and loads nothing: render the rows
 * in order, and only the children of expanded rows.
 *
 * Screen readers announce the table by its `TableCaption`. Mark a column's `TableHead` and its
 * `TableCell`s alike with `narrow`, and keep hidden values in peek and on the row's page.
 */
export function Table({
  sort: sortProp,
  defaultSort,
  onSortChange,
  expandedValues: expandedValuesProp,
  defaultExpandedValues,
  onExpandedValuesChange,
  selectedValues: selectedValuesProp,
  defaultSelectedValues,
  onSelectedValuesChange,
  peekValue: peekValueProp,
  defaultPeekValue,
  onPeekValueChange,
  render,
  className,
  ref,
  ...props
}: TableProps): React.ReactElement {
  const rootRef = React.useRef<HTMLTableElement>(null)
  const [activeValue, setActiveValue] = React.useState<string | null>(null)
  const [sort, setSort] = useControllable<TableSort | null>(
    sortProp,
    defaultSort ?? null,
    onSortChange === undefined ? undefined : (next) => next !== null && onSortChange(next)
  )
  const [expandedValues, setExpandedValues] = useControllable(
    expandedValuesProp,
    defaultExpandedValues ?? [],
    onExpandedValuesChange
  )
  const [selectedValues, setSelectedValues] = useControllable(
    selectedValuesProp,
    defaultSelectedValues ?? [],
    onSelectedValuesChange
  )
  const [peekValue, setPeekValue] = useControllable(
    peekValueProp,
    defaultPeekValue ?? null,
    onPeekValueChange
  )
  const isSortable = isSet(sortProp, defaultSort, onSortChange)
  const isSelectable = isSet(selectedValuesProp, defaultSelectedValues, onSelectedValuesChange)
  const isPeekable = isSet(peekValueProp, defaultPeekValue, onPeekValueChange)
  const isInteractive =
    isSortable ||
    isSelectable ||
    isPeekable ||
    isSet(expandedValuesProp, defaultExpandedValues, onExpandedValuesChange)

  const selected = React.useMemo(() => new Set(selectedValues), [selectedValues])
  const expanded = React.useMemo(() => new Set(expandedValues), [expandedValues])

  const latest = React.useRef({ sortBy, handleRowKeyDown, toggleSelected, toggleExpanded })
  useIsoLayoutEffect(() => {
    latest.current = { sortBy, handleRowKeyDown, toggleSelected, toggleExpanded }
  })

  const actions = React.useMemo<TableActions>(
    () => ({
      onSort: (column) => latest.current.sortBy(column),
      onRowFocus: setActiveValue,
      onRowKeyDown: (event, row) => latest.current.handleRowKeyDown(event, row),
      onToggleSelected: (values) => latest.current.toggleSelected(values),
      onToggleExpanded: (value) => latest.current.toggleExpanded(value)
    }),
    []
  )

  const state = React.useMemo<TableState>(
    () => ({
      isInteractive,
      isSortable,
      isSelectable,
      sort,
      activeValue,
      peekValue,
      selectedValues,
      expandedValues,
      ...actions,
      selected,
      expanded
    }),
    [
      isInteractive,
      isSortable,
      isSelectable,
      sort,
      activeValue,
      peekValue,
      selectedValues,
      expandedValues,
      actions,
      selected,
      expanded
    ]
  )
  const [store] = React.useState(() => createTableStore(state))

  useIsoLayoutEffect(() => {
    store.setState(state)
  }, [store, state])

  function sortBy(column: string) {
    setSort({
      column,
      direction:
        sort?.column === column && sort.direction === 'ascending' ? 'descending' : 'ascending'
    })
  }

  function toggleSelected(values: ReadonlyArray<string>) {
    const isAllSelected = values.every((value) => selected.has(value))
    const toggled = new Set(values)
    setSelectedValues(
      isAllSelected
        ? selectedValues.filter((value) => !toggled.has(value))
        : [...selectedValues, ...values.filter((value) => !selected.has(value))]
    )
  }

  function setExpanded(value: string, isExpanded: boolean) {
    if (expanded.has(value) === isExpanded) {
      return
    }
    setExpandedValues(
      isExpanded
        ? [...expandedValues, value]
        : expandedValues.filter((expanded) => expanded !== value)
    )
  }

  function toggleExpanded(value: string) {
    setExpanded(value, !expanded.has(value))
  }

  function focusRow(
    rows: ReadonlyArray<HTMLTableRowElement>,
    row: HTMLTableRowElement | undefined
  ) {
    if (row === undefined) {
      return
    }
    row.focus()
    const record = recordRow(rows, row)?.dataset.value
    if (peekValue !== null && record !== undefined && record !== peekValue) {
      setPeekValue(record)
    }
  }

  function handleRowKeyDown(event: React.KeyboardEvent<HTMLTableRowElement>, target: RowTarget) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    const row = event.currentTarget
    const rows = bodyRows(rootRef.current)
    const index = rows.indexOf(row)
    const isExpandable = row.hasAttribute('aria-expanded')
    const isExpanded = row.getAttribute('aria-expanded') === 'true'
    switch (event.key) {
      case ' ': {
        event.preventDefault()
        if (event.shiftKey) {
          toggleRowSelected(row, target)
        } else if (target.kind === 'group') {
          setExpanded(target.value, !isExpanded)
        } else {
          const record = recordRow(rows, row)?.dataset.value
          if (isPeekable && record !== undefined) {
            setPeekValue(peekValue === record ? null : record)
          }
        }
        return
      }
      case 'x':
      case 'X':
        event.preventDefault()
        toggleRowSelected(row, target)
        return
      case 'Enter':
        event.preventDefault()
        if (target.kind === 'group') {
          setExpanded(target.value, !isExpanded)
        } else {
          recordLink(rows, row)?.click()
        }
        return
      case 'ArrowRight':
        event.preventDefault()
        if (!isExpandable) {
          return
        }
        if (isExpanded) {
          focusRow(rows, rows[index + 1])
        } else {
          setExpanded(target.value, true)
        }
        return
      case 'ArrowLeft':
        event.preventDefault()
        if (isExpanded) {
          setExpanded(target.value, false)
        } else {
          focusRow(rows, parentRow(rows, row))
        }
        return
      case 'ArrowDown':
        event.preventDefault()
        focusRow(rows, rows[index + 1])
        return
      case 'ArrowUp': {
        event.preventDefault()
        if (index > 0) {
          focusRow(rows, rows[index - 1])
          return
        }
        const buttons = headerButtons(row)
        ;(buttons.find((button) => button.closest('[aria-sort]') !== null) ?? buttons[0])?.focus()
        return
      }
      case 'Home':
        event.preventDefault()
        focusRow(rows, rows[0])
        return
      case 'End':
        event.preventDefault()
        focusRow(rows, rows.at(-1))
        return
      case 'Escape':
        if (peekValue !== null) {
          setPeekValue(null)
        } else if (selectedValues.length > 0) {
          setSelectedValues([])
        }
        return
      default:
        return
    }
  }

  function toggleRowSelected(row: HTMLTableRowElement, target: RowTarget) {
    if (row.querySelector(selectSelector) === null) {
      return
    }
    toggleSelected(target.kind === 'group' ? target.values : [target.value])
  }

  const registerRow = React.useCallback((value: string) => {
    setActiveValue((active) => active ?? value)
    return () => {
      const first = bodyRows(rootRef.current)[0]?.dataset.value ?? null
      setActiveValue((active) => (active === value ? first : active))
    }
  }, [])

  const config = React.useMemo<TableConfig>(
    () => ({ isInteractive, isSortable, isSelectable, store, registerRow }),
    [isInteractive, isSortable, isSelectable, store, registerRow]
  )

  const element = useRender({
    defaultTagName: 'table',
    render,
    ref: ref === undefined ? rootRef : [ref, rootRef],
    state: { slot: 'table' },
    props: mergeProps<'table'>(
      {
        role: isInteractive ? 'treegrid' : undefined,
        'aria-multiselectable': isSelectable ? true : undefined,
        className: cn('w-full caption-top border-collapse text-sm', className)
      },
      props
    )
  })

  return (
    <TableConfigContext.Provider value={config}>
      <div data-slot="table-container" className="@container relative w-full overflow-x-auto">
        {element}
      </div>
    </TableConfigContext.Provider>
  )
}

function useTableConfig(): TableConfig {
  const config = React.useContext(TableConfigContext)
  if (config === null) {
    throw new Error('Table parts must be rendered inside a Table.')
  }
  return config
}

function identity(table: TableValue): TableValue {
  return table
}

function useTableSelector<TSelected>(selector: (state: TableState) => TSelected): TSelected {
  const { store } = useTableConfig()
  const getSnapshot = () => selector(store.getState())
  return React.useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}

/**
 * Reads the enclosing `Table`'s state and actions. Throws outside a `Table`. Without a selector, the component re-renders on every change to the table's state, such as each arrow-key
 * move. With one, it re-renders only when the selector's result changes by `Object.is`: return a
 * primitive or a value read from the table, such as `(table) => table.activeValue === value`,
 * never a new object or array.
 */
export function useTable(): TableValue
export function useTable<TSelected>(selector: (table: TableValue) => TSelected): TSelected
// biome-ignore lint/style/useComponentExportOnlyModules: custom row parts read the table state through this hook
export function useTable<TSelected>(
  selector?: (table: TableValue) => TSelected
): TableValue | TSelected {
  const select: (table: TableValue) => TableValue | TSelected = selector ?? identity
  return useTableSelector(select)
}

/**
 * The table's name; screen readers announce the table by it. Hide it with `sr-only` when a heading
 * beside the table already names it.
 */
export function TableCaption({
  render,
  className,
  ...props
}: useRender.ComponentProps<'caption'>): React.ReactElement {
  return useRender({
    defaultTagName: 'caption',
    render,
    state: { slot: 'table-caption' },
    props: mergeProps<'caption'>(
      { className: cn('pb-2 text-left font-medium text-sm', className) },
      props
    )
  })
}

/** A group of `TableColumn`s, placed after `TableCaption` and before `TableHeader`. */
export function TableColumnGroup({
  render,
  ...props
}: useRender.ComponentProps<'colgroup'>): React.ReactElement {
  return useRender({
    defaultTagName: 'colgroup',
    render,
    state: { slot: 'table-column-group' },
    props
  })
}

/** One column, or `span` columns, of a `TableColumnGroup`. */
export function TableColumn({
  render,
  ...props
}: useRender.ComponentProps<'col'>): React.ReactElement {
  return useRender({ defaultTagName: 'col', render, state: { slot: 'table-column' }, props })
}

type Section = 'head' | 'body' | 'foot'

const SectionContext = React.createContext<Section>('body')

/** The header rows, holding one `TableHead` per column. */
export function TableHeader({
  render,
  className,
  ...props
}: useRender.ComponentProps<'thead'>): React.ReactElement {
  const element = useRender({
    defaultTagName: 'thead',
    render,
    state: { slot: 'table-header' },
    props: mergeProps<'thead'>({ className }, props)
  })
  return <SectionContext.Provider value="head">{element}</SectionContext.Provider>
}

/** The body rows. */
export function TableBody({
  render,
  ...props
}: useRender.ComponentProps<'tbody'>): React.ReactElement {
  const element = useRender({
    defaultTagName: 'tbody',
    render,
    state: { slot: 'table-body' },
    props
  })
  return <SectionContext.Provider value="body">{element}</SectionContext.Provider>
}

/** Summary rows, such as totals, after the body. */
export function TableFooter({
  render,
  className,
  ...props
}: useRender.ComponentProps<'tfoot'>): React.ReactElement {
  const element = useRender({
    defaultTagName: 'tfoot',
    render,
    state: { slot: 'table-footer' },
    props: mergeProps<'tfoot'>({ className: cn('font-medium', className) }, props)
  })
  return <SectionContext.Provider value="foot">{element}</SectionContext.Provider>
}

type RowContextValue =
  | { kind: 'static' }
  | { kind: 'loading' }
  | {
      kind: 'record' | 'group'
      value: string
      values: ReadonlyArray<string>
      nameId: string
      selectedCount: number
      isExpanded: boolean
      setHasSelect: (hasSelect: boolean) => void
      setHasExpand: (hasExpand: boolean) => void
    }

const RowContext = React.createContext<RowContextValue>({ kind: 'static' })

const rowKeyShortcuts =
  'Space Shift+Space X Enter ArrowUp ArrowDown ArrowLeft ArrowRight Home End Escape'

const rowClass =
  'group/table-row relative isolate *:first:before:pointer-events-none *:first:before:absolute *:first:before:inset-0 *:first:before:-z-1'

const edgeRowClass =
  'relative isolate *:first:before:pointer-events-none *:first:before:absolute *:first:before:inset-0 *:first:before:-z-1 *:first:before:bg-muted'

const staticRowClass: Record<Section, string> = {
  head: cn(edgeRowClass, '*:first:before:rounded-t-sm'),
  body: rowClass,
  foot: cn(edgeRowClass, '*:first:before:rounded-b-sm')
}

function handleRowClick(event: React.MouseEvent<HTMLTableRowElement>) {
  const isControl =
    event.target instanceof Element &&
    event.target.closest("a, button, input, label, [role='checkbox']") !== null
  if (isControl || window.getSelection()?.isCollapsed === false) {
    return
  }
  const row = event.currentTarget
  recordLink(bodyRows(row.closest('table')), row)?.click()
}

function handleRowPointerEnter(event: React.PointerEvent<HTMLTableRowElement>) {
  const row = event.currentTarget
  row.toggleAttribute('data-opens', recordLink(bodyRows(row.closest('table')), row) !== undefined)
}

function countIn(set: ReadonlySet<string>, values: ReadonlyArray<string>): number {
  let count = 0
  for (const value of values) {
    if (set.has(value)) {
      count += 1
    }
  }
  return count
}

function useBodyRow(
  kind: 'record' | 'group',
  value: string,
  values: ReadonlyArray<string>,
  level: number
) {
  const { isInteractive, isSelectable, store, registerRow } = useTableConfig()
  const section = React.useContext(SectionContext)
  const nameId = React.useId()
  const [hasSelect, setHasSelect] = React.useState(false)
  const [hasExpand, setHasExpand] = React.useState(false)
  const isActive = useTableSelector((state) => state.activeValue === value)
  const isPeeked = useTableSelector((state) => state.peekValue === value)
  const isExpanded = useTableSelector((state) => state.expanded.has(value))
  const selectedCount = useTableSelector((state) => countIn(state.selected, values))
  const isSelected = values.length > 0 && selectedCount === values.length
  const target: RowTarget = kind === 'group' ? { kind, value, values } : { kind, value }

  React.useEffect(
    () => (section === 'body' ? registerRow(value) : undefined),
    [section, registerRow, value]
  )

  const context = React.useMemo<RowContextValue>(
    () => ({ kind, value, values, nameId, selectedCount, isExpanded, setHasSelect, setHasExpand }),
    [kind, value, values, nameId, selectedCount, isExpanded]
  )
  const state = {
    slot: kind === 'group' ? 'table-group-row' : 'table-row',
    value,
    peeked: isPeeked
  }
  const props: React.ComponentProps<'tr'> = isInteractive
    ? {
        tabIndex: isActive ? 0 : -1,
        'aria-level': level,
        'aria-expanded': hasExpand ? isExpanded : undefined,
        'aria-selected': isSelectable && hasSelect ? isSelected : undefined,
        'aria-labelledby': nameId,
        'aria-keyshortcuts': rowKeyShortcuts,
        onFocus: (event) => {
          if (event.target === event.currentTarget) {
            store.getState().onRowFocus(value)
          }
        },
        onKeyDown: (event) => store.getState().onRowKeyDown(event, target)
      }
    : {}
  return { context, state, props }
}

/** Props for {@link TableRow}. */
export type TableRowProps = useRender.ComponentProps<'tr'> & {
  /**
   * Give one to every body row of a table that sets any `Table` state prop; omit it in header and
   * footer rows.
   */
  value?: string
  /** Set one higher than the parent record's level on its child rows. */
  level?: number
}

/** One row; a body row with a `value` is a record or a child row. */
export function TableRow({ value, level, ...props }: TableRowProps): React.ReactElement {
  return value === undefined ? (
    <StaticRow {...props} />
  ) : (
    <BodyRow kind="record" value={value} values={[value]} level={level ?? 1} {...props} />
  )
}

function StaticRow({ render, className, ...props }: useRender.ComponentProps<'tr'>) {
  const section = React.useContext(SectionContext)
  return useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: 'table-row' },
    props: mergeProps<'tr'>({ className: cn(staticRowClass[section], className) }, props)
  })
}

function BodyRow({
  kind,
  value,
  values,
  level,
  render,
  className,
  ...props
}: useRender.ComponentProps<'tr'> & {
  kind: 'record' | 'group'
  value: string
  values: ReadonlyArray<string>
  level: number
}) {
  const row = useBodyRow(kind, value, values, level)
  const element = useRender({
    defaultTagName: 'tr',
    render,
    state: row.state,
    props: mergeProps<'tr'>(
      row.props,
      {
        onClick: handleRowClick,
        onPointerEnter: handleRowPointerEnter,
        className: cn(
          rowClass,
          'has-data-[slot=table-row-link]:cursor-pointer data-opens:cursor-pointer outline-none focus-visible:*:first:before:inset-ring focus-visible:*:first:before:inset-ring-ring/40 data-peeked:*:first:before:inset-ring data-peeked:*:first:before:inset-ring-ring/40',
          kind === 'group'
            ? 'h-9 *:first:before:bg-muted/40 hover:*:first:before:bg-muted/70 pointer-coarse:h-11'
            : 'h-11 hover:*:first:before:bg-foreground/4 focus-visible:*:first:before:bg-foreground/4 data-peeked:*:first:before:bg-foreground/4 aria-selected:*:first:before:bg-foreground/4 aria-selected:hover:*:first:before:bg-foreground/7',
          className
        )
      },
      props
    )
  })
  return <RowContext.Provider value={row.context}>{element}</RowContext.Provider>
}

/** Props for {@link TableGroupRow}. */
export type TableGroupRowProps = useRender.ComponentProps<'tr'> & {
  /** The group is expanded while this value is in `expandedValues`. */
  value: string
  /** The rows its `TableRowSelect` selects together. */
  values: ReadonlyArray<string>
  level?: number
}

/**
 * The header row of a group. Keep its counts and sums while the group is collapsed. Enter and Space
 * toggle it; render its rows after it only while it is expanded, and hide a group with no rows.
 */
export function TableGroupRow({
  value,
  values,
  level,
  ...props
}: TableGroupRowProps): React.ReactElement {
  return <BodyRow kind="group" value={value} values={values} level={level ?? 1} {...props} />
}

/** A placeholder row for loading; compose the same cells as the rows that replace it. */
export function TableRowLoading({
  render,
  className,
  ...props
}: useRender.ComponentProps<'tr'>): React.ReactElement {
  const element = useRender({
    defaultTagName: 'tr',
    render,
    state: { slot: 'table-row-loading' },
    props: mergeProps<'tr'>(
      { className: cn(rowClass, 'h-11', className), 'aria-hidden': true },
      props
    )
  })
  return <RowContext.Provider value={{ kind: 'loading' }}>{element}</RowContext.Provider>
}

/** How a column behaves when the table is narrow. */
export type TableNarrow = 'keep' | 'abbreviate' | 'hide'

const narrowClass: Readonly<Record<TableNarrow, string>> = {
  keep: '',
  abbreviate:
    '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline',
  hide: '@max-abbreviate:**:data-[abbreviation=long]:sr-only @max-abbreviate:**:data-[abbreviation=short]:inline @max-hide:hidden'
}

/** Props for {@link TableHead} and {@link TableCell}. */
type CellOptions = {
  /** Set `"end"` on a numeric column. */
  align?: 'start' | 'end'
  /** Set on a column's `TableHead` and `TableCell`s alike. */
  narrow?: TableNarrow
}

function Bar({ className }: { className: string }) {
  return (
    <span
      className={cn('block h-2 rounded-sm bg-foreground/8 motion-safe:animate-pulse', className)}
    />
  )
}

function cellClass({ align = 'start', narrow = 'keep' }: CellOptions): string {
  return cn(
    'whitespace-nowrap px-2 align-middle',
    align === 'end' && 'text-right tabular-nums',
    narrowClass[narrow]
  )
}

/** Props for {@link TableHead}. */
export type TableHeadProps = Omit<useRender.ComponentProps<'th'>, 'align'> &
  CellOptions & {
    /**
     * In `TableHeader`, the key `TableSort` names. When the `Table` is sortable, the header is a
     * button that sorts by it and carries `aria-sort` while sorted.
     */
    column?: string
  }

/**
 * A header cell. In a body or footer row it names the row; screen readers read a row by it, so hold
 * the row's `TableRowLink` or the group's name.
 */
export function TableHead(props: TableHeadProps): React.ReactElement {
  const section = React.useContext(SectionContext)
  const { isSortable } = useTableConfig()
  return section === 'head' && props.column !== undefined && isSortable ? (
    <SortableHead {...props} column={props.column} />
  ) : (
    <HeadCell {...props} sortColumn={null} direction={null} />
  )
}

function SortableHead(props: TableHeadProps & { column: string }) {
  const direction = useTableSelector((state) =>
    state.sort?.column === props.column ? state.sort.direction : null
  )
  return <HeadCell {...props} sortColumn={props.column} direction={direction} />
}

function HeadCell({
  column: _column,
  sortColumn,
  direction,
  align,
  narrow,
  render,
  className,
  children,
  ...props
}: TableHeadProps & { sortColumn: string | null; direction: TableSortDirection | null }) {
  const section = React.useContext(SectionContext)
  const row = React.useContext(RowContext)
  const isColumnHeader = section === 'head'

  return useRender({
    defaultTagName: 'th',
    render,
    state: { slot: 'table-head' },
    props: mergeProps<'th'>(
      {
        scope: isColumnHeader ? 'col' : 'row',
        id: row.kind === 'record' || row.kind === 'group' ? row.nameId : undefined,
        'aria-sort': direction ?? undefined,
        className: cn(
          'text-left',
          cellClass({ align, narrow }),
          isColumnHeader
            ? 'h-9 font-medium text-muted-foreground text-xs'
            : 'font-normal has-data-[slot=table-row-link]:w-full has-data-[slot=table-row-link]:max-w-0',
          className
        ),
        children:
          row.kind === 'loading' && children !== undefined && children !== null ? (
            <Bar className="w-32 max-w-full" />
          ) : sortColumn !== null ? (
            <SortButton column={sortColumn} direction={direction} align={align ?? 'start'}>
              {children}
            </SortButton>
          ) : (
            children
          )
      },
      props
    )
  })
}

function handleHeaderKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
  const buttons = headerButtons(event.currentTarget)
  const index = buttons.indexOf(event.currentTarget)
  switch (event.key) {
    case 'ArrowRight':
      event.preventDefault()
      buttons[index + 1]?.focus()
      return
    case 'ArrowLeft':
      event.preventDefault()
      buttons[index - 1]?.focus()
      return
    case 'ArrowDown':
      event.preventDefault()
      event.currentTarget
        .closest('table')
        ?.querySelector<HTMLElement>(`${rowSelector}[tabindex="0"]`)
        ?.focus()
      return
    default:
      return
  }
}

function SortButton({
  column,
  direction,
  align,
  children
}: {
  column: string
  direction: TableSortDirection | null
  align: 'start' | 'end'
  children: React.ReactNode
}) {
  const { store } = useTableConfig()
  const isTabStop = useTableSelector((state) => state.activeValue === null)
  return (
    <button
      type="button"
      tabIndex={isTabStop ? 0 : -1}
      onClick={() => store.getState().onSort(column)}
      onKeyDown={handleHeaderKeyDown}
      className={cn(
        'group/sort inline-flex min-h-6 cursor-pointer items-center gap-related rounded-sm font-medium outline-hidden hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11',
        align === 'end' && 'flex-row-reverse',
        direction !== null && 'text-foreground'
      )}
    >
      {children}
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className={cn(
          'size-3.5 shrink-0',
          direction === null &&
            'invisible group-hover/sort:visible group-focus-visible/sort:visible pointer-coarse:visible',
          direction === 'descending' && 'rotate-180'
        )}
      >
        <path
          d="M8 12.5v-9M4.5 7 8 3.5 11.5 7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}

/** Props for {@link TableCell}. */
export type TableCellProps = Omit<useRender.ComponentProps<'td'>, 'align'> & CellOptions

function isRowControl(children: React.ReactNode): boolean {
  return (
    React.isValidElement(children) &&
    (children.type === TableRowSelect || children.type === TableRowExpand)
  )
}

/** A data cell. */
export function TableCell({
  align,
  narrow,
  render,
  className,
  children,
  ...props
}: TableCellProps): React.ReactElement {
  const row = React.useContext(RowContext)
  const { isInteractive } = useTableConfig()
  return useRender({
    defaultTagName: 'td',
    render,
    state: { slot: 'table-cell' },
    props: mergeProps<'td'>(
      {
        role: isInteractive ? 'gridcell' : undefined,
        className: cn(cellClass({ align, narrow }), className),
        children:
          row.kind === 'loading' &&
          children !== undefined &&
          children !== null &&
          !isRowControl(children) ? (
            <Bar className={cn('w-16', align === 'end' && 'ml-auto')} />
          ) : (
            children
          )
      },
      props
    )
  })
}

/** A line under a cell's value, drawn only on a narrow table; put a hidden column's value here. */
export function TableCellDetail({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'table-cell-detail' },
    props: mergeProps<'span'>(
      { className: cn('block truncate text-muted-foreground text-xs @hide:hidden', className) },
      props
    )
  })
}

function useBodyRowPart(part: string) {
  const row = React.useContext(RowContext)
  if (row.kind === 'static') {
    throw new Error(
      `${part} must be rendered inside a TableRow with a value, a TableGroupRow or a TableRowLoading.`
    )
  }
  return row
}

const controlClass = 'flex size-6 shrink-0 items-center justify-center pointer-coarse:size-11'

/** Props for {@link TableRowSelect}. */
export type TableRowSelectProps = Omit<
  CheckboxProps,
  'checked' | 'defaultChecked' | 'indeterminate' | 'onCheckedChange'
>

/**
 * The row's selection checkbox; a row without one cannot be selected. Screen readers hear "Select"
 * and the row's name. It is not a tab stop: X or Shift+Space on the focused row toggles it.
 */
export function TableRowSelect({ className, ...props }: TableRowSelectProps): React.ReactElement {
  const row = useBodyRowPart('TableRowSelect')
  const { store } = useTableConfig()
  const labelId = React.useId()
  const setHasSelect = row.kind === 'loading' ? null : row.setHasSelect

  React.useEffect(() => {
    setHasSelect?.(true)
    return () => setHasSelect?.(false)
  }, [setHasSelect])

  if (row.kind === 'loading') {
    return <span data-slot="table-row-select" className={controlClass} />
  }

  const { selectedCount } = row
  return (
    <span
      data-slot="table-row-select"
      className={cn(
        controlClass,
        'invisible has-data-checked:visible has-data-indeterminate:visible pointer-coarse:visible group-hover/table-row:visible group-focus-visible/table-row:visible'
      )}
    >
      <span id={labelId} className="sr-only">
        Select
      </span>
      <Tooltip.Root>
        <Tooltip.Trigger
          delay={300}
          render={
            <Checkbox
              tabIndex={-1}
              checked={row.values.length > 0 && selectedCount === row.values.length}
              indeterminate={selectedCount > 0 && selectedCount < row.values.length}
              onCheckedChange={() => store.getState().onToggleSelected(row.values)}
              aria-labelledby={`${labelId} ${row.nameId}`}
              className={className}
              {...props}
            />
          }
        />
        <Tooltip.Portal>
          <Tooltip.Positioner side="top" sideOffset={4} className="z-popover">
            <Tooltip.Popup className="rounded-sm bg-foreground px-1.5 py-0.5 text-background text-xs">
              {row.kind === 'group' ? 'Select group · X' : 'Select · X'}
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </span>
  )
}

/** Props for {@link TableRowExpand}. */
export type TableRowExpandProps = Omit<React.ComponentProps<'button'>, 'children' | 'type'>

/**
 * The chevron that shows or hides the row's children; render it only on a row that has children.
 * Screen readers hear "Expand" or "Collapse", described by the row's name. It is not a tab stop: →
 * and ← on the focused row expand and collapse it.
 */
export function TableRowExpand({ className, ...props }: TableRowExpandProps): React.ReactElement {
  const row = useBodyRowPart('TableRowExpand')
  const { store } = useTableConfig()
  const setHasExpand = row.kind === 'loading' ? null : row.setHasExpand

  React.useEffect(() => {
    setHasExpand?.(true)
    return () => setHasExpand?.(false)
  }, [setHasExpand])

  if (row.kind === 'loading') {
    return <span data-slot="table-row-expand" className={controlClass} />
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={300}
        render={
          <button
            {...mergeProps<'button'>(
              {
                type: 'button',
                tabIndex: -1,
                'aria-label': row.isExpanded ? 'Collapse' : 'Expand',
                'aria-describedby': row.nameId,
                onClick: () => store.getState().onToggleExpanded(row.value),
                className: cn(
                  controlClass,
                  'cursor-pointer rounded-sm text-muted-foreground transition-colors hover:bg-foreground/7 hover:text-foreground',
                  className
                )
              },
              props
            )}
            data-slot="table-row-expand"
          />
        }
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className={cn('size-4 motion-safe:transition-transform', row.isExpanded && 'rotate-90')}
        >
          <path
            d="M6 3.5 10.5 8 6 12.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={4} className="z-popover">
          <Tooltip.Popup className="rounded-sm bg-foreground px-1.5 py-0.5 text-background text-xs">
            {row.isExpanded ? 'Collapse · ←' : 'Expand · →'}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/**
 * The link to the row's own page, holding the row's name. A click anywhere on the row follows
 * it, except on the row's checkbox and chevron; Enter on the focused row follows it too. Pass
 * your router's link through `render`. It is not a tab stop: the row is.
 */
export function TableRowLink({
  render,
  className,
  children,
  ...props
}: useRender.ComponentProps<'a'>): React.ReactElement {
  const row = useBodyRowPart('TableRowLink')
  const isLoading = row.kind === 'loading'
  return useRender({
    defaultTagName: 'a',
    render: isLoading ? <span /> : render,
    state: { slot: 'table-row-link' },
    props: isLoading
      ? { className: 'block', children: <Bar className="w-32 max-w-full" /> }
      : mergeProps<'a'>(
          {
            tabIndex: -1,
            className: cn('block truncate font-medium outline-none', className),
            children
          },
          props
        )
  })
}
