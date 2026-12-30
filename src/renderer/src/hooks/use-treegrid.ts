import { type Expansion, expansionKeys, useIsExpanded } from '@renderer/hooks/use-expansion'
import { createKeyDownHandler, type KeyBinding } from '@renderer/hooks/use-key-bindings'
import { type Peek, peekKeys, useIsPeeked } from '@renderer/hooks/use-peek'
import {
  type RovingFocus,
  type RovingFocusItemProps,
  type RovingFocusMove,
  rovingFocusKeys,
  useRovingFocus,
  useRovingItem
} from '@renderer/hooks/use-roving-focus'
import { type Selection, selectionKeys, useIsSelected } from '@renderer/hooks/use-selection'
import { silentSource, useIsoLayoutEffect, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

/**
 * The keys `useTreegrid` binds by default, from the design rules: ↑ ↓ Home End move between rows,
 * and ↑ from the first row moves to the sorted header; → expands a row, then moves into it; ←
 * collapses it, then moves to its parent; where → or ← does none of that, the browser scrolls a
 * wide table sideways, and Shift+→ Shift+← scroll it from any row; Enter opens the row's
 * `TableRowLink`; Space peeks the row; Enter and Space toggle a group; X or Shift+Space toggles
 * selection; Control+A or Meta+A selects every selectable row; Tab moves from a row to its
 * `TableRowAction`; Esc closes peek, then clears the selection.
 */
export const treegridKeys = {
  next: rovingFocusKeys.next,
  previous: rovingFocusKeys.previous,
  first: rovingFocusKeys.first,
  last: rovingFocusKeys.last,
  parent: rovingFocusKeys.parent,
  action: rovingFocusKeys.action,
  expand: expansionKeys.expand,
  collapse: expansionKeys.collapse,
  toggle: expansionKeys.toggle,
  activate: ['Enter'],
  peek: peekKeys.toggle,
  select: selectionKeys.toggle,
  selectAll: ['Control+A', 'Meta+A'],
  scrollStart: ['Shift+ArrowLeft'],
  scrollEnd: ['Shift+ArrowRight'],
  close: peekKeys.close
} as const

/** Shortcuts, in `aria-keyshortcuts` syntax, for each action in {@link treegridKeys}. */
export type TreegridKeys = { readonly [Action in keyof typeof treegridKeys]: ReadonlyArray<string> }

/**
 * The selection `useTreegrid` reads and changes: `useSelection()` returns one, and an object with
 * the same methods, such as one over a TanStack Table `rowSelection` atom, works too.
 */
export type TreegridSelection = Pick<
  Selection,
  'subscribe' | 'getSelectedValues' | 'isSelected' | 'toggle' | 'clear'
>

/** The expanded rows `useTreegrid` reads and changes; `useExpansion()` returns one. */
export type TreegridExpansion = Pick<Expansion, 'subscribe' | 'isExpanded' | 'setExpanded'>

/** The peek `useTreegrid` reads and changes; `usePeek()` returns one. */
export type TreegridPeek = Pick<
  Peek,
  'subscribe' | 'getPeekValue' | 'isPeeked' | 'toggle' | 'close' | 'follow'
>

/**
 * Options for {@link useTreegrid}. Pass the state the table shows; leave one out to leave its
 * behaviour and its keys out. Pass the same objects on every render. Sort is not an option: ↑ from
 * the first row finds the sorted column from the `aria-sort` its `TableHead` renders.
 */
export type UseTreegridOptions = {
  /** Without it no row is selectable, and X and Esc do not select or clear. */
  selection?: TreegridSelection | undefined
  /** Without it no row expands, and → ← Enter and Space on a group row only move focus. */
  expansion?: TreegridExpansion | undefined
  /** Without it Space does nothing and no row is drawn peeked. */
  peek?: TreegridPeek | undefined
  /**
   * The value of every selectable row, including rows a collapsed row hides. Without it Control+A
   * and Meta+A select the page's text, as the browser does.
   */
  selectableValues?: ReadonlyArray<string> | undefined
  /**
   * Replaces the keys of any action in {@link treegridKeys}; pass `[]` to turn an action off. The
   * focused row still keeps Space, ↑ and ↓ from scrolling the page.
   */
  keys?: Partial<TreegridKeys> | undefined
}

/** Options for {@link useTreegridRow}. */
export type TreegridRowOptions = {
  /** Set on a row with children, so screen readers hear it as expanded or collapsed. */
  expandable?: boolean | undefined
  /** Defaults to `true`; set `false` on a row without a `TableRowSelect`. */
  selectable?: boolean | undefined
}

/** Props for a body `TableRow` or `TableGroupRow`, the row's one focus target. */
export type TreegridRowProps = RovingFocusItemProps & {
  selected: boolean | undefined
  expanded: boolean | undefined
  peeked: boolean
  'aria-keyshortcuts': string
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  onClick: (event: React.MouseEvent<HTMLElement>) => void
  onPointerEnter: (event: React.PointerEvent<HTMLElement>) => void
}

/**
 * Props for the row's `TableRowSelect`: its state, a press that toggles it, and the key that does
 * the same on the focused row. Spread them after your own `label`.
 */
export type TreegridSelectProps = {
  checked: boolean
  indeterminate: boolean
  onCheckedChange: () => void
  shortcut: string | undefined
}

/**
 * Props for the row's `TableRowExpand`: "Expand" or "Collapse" with the key that does the same on
 * the focused row, and a press that toggles the row. Pass your own `label` after them to reword it.
 */
export type TreegridExpandProps = {
  label: 'Expand' | 'Collapse'
  shortcut: string | undefined
  onClick: () => void
}

/** What {@link useTreegridRow} and {@link useTreegridGroupRow} return, one set of props per part. */
export type TreegridRowState = {
  rowProps: TreegridRowProps
  selectProps: TreegridSelectProps
  expandProps: TreegridExpandProps
}

/** Props {@link useTreegridSortButton} returns for a `TableSortButton`. */
export type TreegridSortButtonProps = {
  tabIndex: 0 | -1
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
}

/** What {@link useTreegrid} returns: the same object while its options stay the same. */
export type Treegrid = {
  /** Call `focus(value)` to move focus to a row, such as after closing a page the row opened. */
  rovingFocus: RovingFocus
  getTableProps: () => {
    ref: (element: HTMLElement | null) => void
    role: 'treegrid'
    'aria-multiselectable': true | undefined
    'data-roving-container': ''
  }
  /** Expands or collapses a row; collapsing it closes peek on a row inside it. */
  setExpanded: (value: string, expanded: boolean) => void
}

type RowKind = 'record' | 'group'

type TreegridCore = {
  selection: TreegridSelection | undefined
  expansion: TreegridExpansion | undefined
  peek: TreegridPeek | undefined
  keys: TreegridKeys
  toggleExpanded: (value: string) => void
  rowShortcuts: (kind: RowKind, selectable: boolean, expandable: boolean) => string
  rowKeyDown: (
    value: string,
    bindings: ReadonlyArray<KeyBinding>
  ) => (event: React.KeyboardEvent<HTMLElement>) => void
  recordBindings: (value: string) => ReadonlyArray<KeyBinding>
  groupBindings: (value: string, values: ReadonlyArray<string>) => ReadonlyArray<KeyBinding>
  onSortButtonKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
}

const cores = new WeakMap<Treegrid, TreegridCore>()

const rowSelector = 'tbody > tr[data-roving-value]'
const groupSlot = 'table-group-row'
const linkSelector = '[data-slot="table-row-link"]'
const selectSelector = '[data-slot="table-row-select"]'
const sortButtonSelector = '[data-slot="table-sort-button"]'
const actionSelector = '[data-table-row-action]:not([disabled])'
const controlSelector = "a, button, input, label, [role='checkbox']"
const scrollKeys = new Set([' ', 'ArrowUp', 'ArrowDown'])
const scrollStep = 40

const moves: ReadonlyArray<RovingFocusMove> = ['next', 'previous', 'first', 'last']

const noSelection: Pick<Selection, 'subscribe' | 'isSelected'> = {
  ...silentSource,
  isSelected: () => false
}
const noPeek: Pick<Peek, 'subscribe' | 'isPeeked'> = { ...silentSource, isPeeked: () => false }
const noExpansion: Pick<Expansion, 'subscribe' | 'isExpanded'> = {
  ...silentSource,
  isExpanded: () => false
}

function bodyRows(root: Element | null): ReadonlyArray<HTMLElement> {
  return root === null ? [] : Array.from(root.querySelectorAll<HTMLElement>(rowSelector))
}

function rowLevel(row: HTMLElement): number {
  return Number(row.getAttribute('aria-level') ?? '1')
}

function parentRow(rows: ReadonlyArray<HTMLElement>, row: HTMLElement): HTMLElement | undefined {
  const level = rowLevel(row)
  return rows
    .slice(0, rows.indexOf(row))
    .reverse()
    .find((other) => rowLevel(other) < level)
}

function childRows(rows: ReadonlyArray<HTMLElement>, row: HTMLElement): ReadonlyArray<HTMLElement> {
  const level = rowLevel(row)
  const after = rows.slice(rows.indexOf(row) + 1)
  const end = after.findIndex((other) => rowLevel(other) <= level)
  return end === -1 ? after : after.slice(0, end)
}

function recordRow(row: HTMLElement | undefined): HTMLElement | undefined {
  if (row === undefined || row.dataset.slot === groupSlot) {
    return undefined
  }
  return row.querySelector(linkSelector) === null
    ? recordRow(parentRow(bodyRows(row.closest('table')), row))
    : row
}

function recordLink(row: HTMLElement): HTMLElement | undefined {
  return recordRow(row)?.querySelector<HTMLElement>(linkSelector) ?? undefined
}

function isOwn(event: React.KeyboardEvent<HTMLElement>): boolean {
  return event.target === event.currentTarget
}

function hasSelect(event: React.KeyboardEvent<HTMLElement>): boolean {
  return isOwn(event) && event.currentTarget.querySelector(selectSelector) !== null
}

function isExpandable(row: HTMLElement): boolean {
  return row.hasAttribute('aria-expanded')
}

function actionOf(event: React.KeyboardEvent<HTMLElement>): HTMLElement | null {
  return event.currentTarget.querySelector<HTMLElement>(actionSelector)
}

function shortcuts(...groups: ReadonlyArray<ReadonlyArray<string> | false>): string {
  return [...new Set(groups.flatMap((group) => (group === false ? [] : group)))].join(' ')
}

function visibleSortButtons(root: Element | null): ReadonlyArray<HTMLElement> {
  return root === null
    ? []
    : Array.from(root.querySelectorAll<HTMLElement>(`thead ${sortButtonSelector}`)).filter(
        (button) => typeof button.checkVisibility !== 'function' || button.checkVisibility()
      )
}

function handleRowPointerEnter(event: React.PointerEvent<HTMLElement>) {
  const row = event.currentTarget
  row.toggleAttribute('data-opens', recordLink(row) !== undefined)
}

function handleRowClick(event: React.MouseEvent<HTMLElement>) {
  if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) {
    return
  }
  if (
    event.target.closest(controlSelector) !== null ||
    window.getSelection()?.isCollapsed === false
  ) {
    return
  }
  recordLink(event.currentTarget)?.click()
}

function coreOf(grid: Treegrid): TreegridCore {
  const core = cores.get(grid)
  if (core === undefined) {
    throw new Error('Pass the object useTreegrid returns.')
  }
  return core
}

function resolveKeys(serialized: string): TreegridKeys {
  const overrides: Partial<TreegridKeys> = JSON.parse(serialized)
  return { ...treegridKeys, ...overrides }
}

/**
 * Wires a `Table` as a treegrid: makes its body rows one tab stop and binds the
 * {@link treegridKeys} to the selection, expansion and peek you pass, from `useSelection`,
 * `useExpansion` and `usePeek` or from objects with the same methods, such as ones over a TanStack
 * Table's atoms. It coordinates them: Esc closes peek before it clears the selection, an open peek
 * follows focus to the next record, and collapsing a row closes peek on a row inside it. A row
 * without a `TableRowLink` acts for the record above it. It holds only the active row, so it never
 * renders again when the state changes: render each body row in its own component and call
 * {@link useTreegridRow} or {@link useTreegridGroupRow} there, and {@link useTreegridSortButton} for
 * each `TableSortButton`. Render the rows in order, only the children of expanded rows, and give a
 * nested row its `level`.
 */
export function useTreegrid({
  selection,
  expansion,
  peek,
  selectableValues,
  keys: keysOption
}: UseTreegridOptions = {}): Treegrid {
  const rovingFocus = useRovingFocus()
  const serializedKeys = JSON.stringify(keysOption ?? {})
  const keys = React.useMemo(() => resolveKeys(serializedKeys), [serializedKeys])
  const [elements] = React.useState<{ root: HTMLElement | null }>(() => ({ root: null }))
  const [selectable] = React.useState<{ values: ReadonlyArray<string> }>(() => ({ values: [] }))
  const selectsAll = selection !== undefined && selectableValues !== undefined

  useIsoLayoutEffect(() => {
    selectable.values = selectableValues ?? []
  })

  return React.useMemo(() => {
    const containerRef = rovingFocus.getContainerProps().ref

    function setRoot(element: HTMLElement | null) {
      elements.root = element
      containerRef(element)
    }

    function rowElement(value: string): HTMLElement | undefined {
      return bodyRows(elements.root).find((row) => row.dataset.rovingValue === value)
    }

    function followFocus(value: string | null) {
      const record = value === null ? undefined : recordRow(rowElement(value))?.dataset.rovingValue
      if (record !== undefined) {
        peek?.follow(record)
      }
    }

    function focusAndFollow(value: string | undefined) {
      if (value !== undefined) {
        followFocus(rovingFocus.focus(value))
      }
    }

    function setExpanded(value: string, expand: boolean) {
      if (expansion === undefined) {
        return
      }
      const rows = bodyRows(elements.root)
      const row = rows.find((other) => other.dataset.rovingValue === value)
      if (!expand && row !== undefined) {
        const hidden = new Set(childRows(rows, row).map((child) => child.dataset.rovingValue))
        const peekValue = peek?.getPeekValue() ?? null
        if (peekValue !== null && hidden.has(peekValue)) {
          peek?.close()
        }
        const activeValue = rovingFocus.getActiveValue()
        if (activeValue !== null && hidden.has(activeValue)) {
          rovingFocus.setActive(value)
        }
      }
      expansion.setExpanded(value, expand)
    }

    function toggleExpanded(value: string) {
      if (expansion !== undefined) {
        setExpanded(value, !expansion.isExpanded(value))
      }
    }

    function focusSortedHeader() {
      const buttons = visibleSortButtons(elements.root)
      const sorted = buttons.find((button) => button.closest('[aria-sort]') !== null)
      ;(sorted ?? buttons[0])?.focus()
    }

    function selectAll() {
      if (selection !== undefined && !selectable.values.every(selection.isSelected)) {
        selection.toggle(selectable.values)
      }
    }

    function scrollSideways(offset: number) {
      elements.root?.closest('[data-slot="table-container"]')?.scrollBy({ left: offset })
    }

    const gridBindings: ReadonlyArray<KeyBinding> = [
      {
        keys: keys.selectAll,
        when: (event) => isOwn(event) && selectsAll,
        run: selectAll
      },
      { keys: keys.scrollStart, when: isOwn, run: () => scrollSideways(-scrollStep) },
      { keys: keys.scrollEnd, when: isOwn, run: () => scrollSideways(scrollStep) }
    ]

    function parentOf(row: HTMLElement): HTMLElement | undefined {
      return parentRow(bodyRows(elements.root), row)
    }

    function moveBindings(from: string): ReadonlyArray<KeyBinding> {
      return moves.map((to) => ({
        keys: keys[to],
        when: isOwn,
        run: () => {
          const moved = rovingFocus.move(to, from)
          if (moved === null && to === 'previous') {
            focusSortedHeader()
          }
          followFocus(moved)
        }
      }))
    }

    const closeBindings: ReadonlyArray<KeyBinding> = [
      {
        keys: keys.close,
        preventDefault: false,
        when: (event) => isOwn(event) && peek !== undefined && peek.getPeekValue() !== null,
        run: () => peek?.close()
      },
      {
        keys: keys.close,
        preventDefault: false,
        when: (event) =>
          isOwn(event) && selection !== undefined && selection.getSelectedValues().length > 0,
        run: () => selection?.clear()
      }
    ]

    function treeBindings(value: string): ReadonlyArray<KeyBinding> {
      return [
        {
          keys: keys.expand,
          when: (event) =>
            isOwn(event) && expansion !== undefined && isExpandable(event.currentTarget),
          run: () =>
            expansion?.isExpanded(value)
              ? followFocus(rovingFocus.move('next', value))
              : setExpanded(value, true)
        },
        {
          keys: keys.collapse,
          when: (event) =>
            isOwn(event) &&
            isExpandable(event.currentTarget) &&
            expansion?.isExpanded(value) === true,
          run: () => setExpanded(value, false)
        },
        {
          keys: keys.parent,
          when: (event) => isOwn(event) && parentOf(event.currentTarget) !== undefined,
          run: (event) => focusAndFollow(parentOf(event.currentTarget)?.dataset.rovingValue)
        },
        ...moveBindings(value),
        ...closeBindings,
        ...gridBindings,
        {
          keys: keys.action,
          preventDefault: false,
          when: (event) => isOwn(event) && actionOf(event) !== null,
          run: (event) => {
            const action = actionOf(event)
            action?.focus()
            if (action !== null && document.activeElement === action) {
              event.preventDefault()
            }
          }
        }
      ]
    }

    function focusSortButton(offset: number) {
      return (event: React.KeyboardEvent<HTMLElement>) => {
        const buttons = visibleSortButtons(elements.root)
        buttons[buttons.indexOf(event.currentTarget) + offset]?.focus()
      }
    }

    const navKeys = [...keys.previous, ...keys.next, ...keys.first, ...keys.last]
    const closeKeys = (peek !== undefined || selection !== undefined) && keys.close

    const grid: Treegrid = {
      rovingFocus,
      getTableProps: () => ({
        ref: setRoot,
        role: 'treegrid',
        'aria-multiselectable': selection === undefined ? undefined : true,
        'data-roving-container': ''
      }),
      setExpanded
    }

    cores.set(grid, {
      selection,
      expansion,
      peek,
      keys,
      toggleExpanded,
      rowShortcuts: (kind, selectable, expandable) =>
        shortcuts(
          kind === 'record' && peek !== undefined && keys.peek,
          selection !== undefined && selectable && keys.select,
          kind === 'record' && keys.activate,
          kind === 'group' && expansion !== undefined && keys.toggle,
          navKeys,
          expansion !== undefined && expandable && [...keys.collapse, ...keys.expand],
          selectsAll && keys.selectAll,
          keys.scrollStart,
          keys.scrollEnd,
          closeKeys
        ),
      rowKeyDown: (value, bindings) => {
        const handle = createKeyDownHandler([...bindings, ...treeBindings(value)])
        return (event) => {
          handle(event)
          if (isOwn(event) && scrollKeys.has(event.key)) {
            event.preventDefault()
          }
        }
      },
      recordBindings: (value) => [
        {
          keys: keys.select,
          when: (event) => selection !== undefined && hasSelect(event),
          run: () => selection?.toggle([value])
        },
        {
          keys: keys.peek,
          when: (event) => isOwn(event) && peek !== undefined,
          run: (event) => {
            const record = recordRow(event.currentTarget)?.dataset.rovingValue
            if (record !== undefined) {
              peek?.toggle(record)
            }
          }
        },
        {
          keys: keys.activate,
          when: isOwn,
          run: (event) => recordLink(event.currentTarget)?.click()
        }
      ],
      groupBindings: (value, values) => [
        {
          keys: keys.select,
          when: (event) => selection !== undefined && hasSelect(event),
          run: () => selection?.toggle(values)
        },
        {
          keys: keys.toggle,
          when: (event) => isOwn(event) && expansion !== undefined,
          run: () => toggleExpanded(value)
        }
      ],
      onSortButtonKeyDown: createKeyDownHandler([
        { keys: keys.expand, run: focusSortButton(1) },
        { keys: keys.collapse, run: focusSortButton(-1) },
        { keys: keys.next, run: () => followFocus(rovingFocus.move('first')) }
      ])
    })
    return grid
  }, [rovingFocus, elements, selectable, selectsAll, keys, selection, expansion, peek])
}

function expandProps(core: TreegridCore, value: string, expanded: boolean): TreegridExpandProps {
  return {
    label: expanded ? 'Collapse' : 'Expand',
    shortcut:
      core.expansion === undefined
        ? undefined
        : (expanded ? core.keys.collapse : core.keys.expand)[0],
    onClick: () => core.toggleExpanded(value)
  }
}

/**
 * Props for the parts of the body row with `value`, a record row or a child row: `rowProps` for
 * `TableRow`, `selectProps` for its `TableRowSelect` and `expandProps` for its `TableRowExpand`.
 * `value` must differ from every other row's. Call it in the component that renders the row; it
 * renders again only when the row's selection, expansion, peek or tab stop changes.
 */
export function useTreegridRow(
  grid: Treegrid,
  value: string,
  { expandable = false, selectable = true }: TreegridRowOptions = {}
): TreegridRowState {
  const core = coreOf(grid)
  const { selection, expansion, peek } = core
  const canSelect = selection !== undefined && selectable
  const canExpand = expansion !== undefined && expandable
  const selected = useIsSelected(canSelect ? selection : noSelection, value)
  const expanded = useIsExpanded(canExpand ? expansion : noExpansion, value)
  const peeked = useIsPeeked(peek ?? noPeek, value)
  const item = useRovingItem(grid.rovingFocus, value)
  const shortcuts = React.useMemo(
    () => core.rowShortcuts('record', selectable, expandable),
    [core, selectable, expandable]
  )
  const onKeyDown = React.useMemo(
    () => core.rowKeyDown(value, core.recordBindings(value)),
    [core, value]
  )
  return {
    rowProps: {
      ...item,
      selected: canSelect ? selected : undefined,
      expanded: canExpand ? expanded : undefined,
      peeked,
      'aria-keyshortcuts': shortcuts,
      onKeyDown,
      onClick: handleRowClick,
      onPointerEnter: handleRowPointerEnter
    },
    selectProps: {
      checked: selected,
      indeterminate: false,
      onCheckedChange: () => selection?.toggle([value]),
      shortcut: canSelect ? core.keys.select[0] : undefined
    },
    expandProps: expandProps(core, value, expanded)
  }
}

type GroupSelection = 'all' | 'some' | 'none'

/**
 * Props for the parts of the `TableGroupRow` with `value`, which must differ from every other
 * row's: `rowProps` for the row, `selectProps` for its `TableRowSelect` and `expandProps` for its
 * `TableRowExpand`. `values` are the group's selectable rows: X on the group row toggles them
 * together, and the row is drawn selected while all of them are.
 */
export function useTreegridGroupRow(
  grid: Treegrid,
  value: string,
  values: ReadonlyArray<string>,
  { selectable = true }: Pick<TreegridRowOptions, 'selectable'> = {}
): TreegridRowState {
  const core = coreOf(grid)
  const { selection, expansion } = core
  const canSelect = selection !== undefined && selectable
  const selected = useStoreValue<GroupSelection>(canSelect ? selection : silentSource, () => {
    if (!canSelect || values.length === 0) {
      return 'none'
    }
    const isSelected = (member: string) => selection.isSelected(member)
    return values.every(isSelected) ? 'all' : values.some(isSelected) ? 'some' : 'none'
  })
  const expanded = useIsExpanded(expansion ?? noExpansion, value)
  const item = useRovingItem(grid.rovingFocus, value)
  const shortcuts = React.useMemo(
    () => core.rowShortcuts('group', selectable, true),
    [core, selectable]
  )
  const onKeyDown = React.useMemo(
    () => core.rowKeyDown(value, core.groupBindings(value, values)),
    [core, value, values]
  )
  return {
    rowProps: {
      ...item,
      selected: canSelect ? selected === 'all' : undefined,
      expanded: expansion === undefined ? undefined : expanded,
      peeked: false,
      'aria-keyshortcuts': shortcuts,
      onKeyDown,
      onClick: handleRowClick,
      onPointerEnter: handleRowPointerEnter
    },
    selectProps: {
      checked: selected === 'all',
      indeterminate: selected === 'some',
      onCheckedChange: () => selection?.toggle(values),
      shortcut: canSelect ? core.keys.select[0] : undefined
    },
    expandProps: expandProps(core, value, expanded)
  }
}

/**
 * Props for a `TableSortButton`, spread after the sort's own `buttonProps`: ← → move between the
 * visible sort buttons and ↓ moves to the first row. The buttons are tab stops only while the
 * table has no row; otherwise ↑ from the first row reaches them, so tell the user, such as in a key
 * hint below the table.
 */
export function useTreegridSortButton(grid: Treegrid): TreegridSortButtonProps {
  const core = coreOf(grid)
  const { rovingFocus } = grid
  const tabIndex = useStoreValue(rovingFocus, () =>
    rovingFocus.getActiveValue() === null ? 0 : -1
  )
  return { tabIndex, onKeyDown: core.onSortButtonKeyDown }
}
