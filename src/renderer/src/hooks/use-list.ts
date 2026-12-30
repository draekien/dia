import { type Expansion, expansionKeys, useIsExpanded } from '@renderer/hooks/use-expansion'
import { createKeyDownHandler, type KeyBinding } from '@renderer/hooks/use-key-bindings'
import { type Peek, peekKeys, useIsPeeked, usePeekValue } from '@renderer/hooks/use-peek'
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
 * The keys `useList` binds by default, from the design rules: ↑ ↓ Home End move focus; ← moves from
 * a row to its group's header; Tab moves from a row to its `ListRowAction`, or into an open peek,
 * and from a group header to its `ListGroupAdd`; Space toggles peek; X or Shift+Space toggles
 * selection; Esc closes peek, then clears the selection; on a group header → expands the group,
 * then moves to its first row, and ← collapses it.
 */
export const listKeys = {
  next: rovingFocusKeys.next,
  previous: rovingFocusKeys.previous,
  first: rovingFocusKeys.first,
  last: rovingFocusKeys.last,
  parent: rovingFocusKeys.parent,
  action: rovingFocusKeys.action,
  peek: peekKeys.toggle,
  select: selectionKeys.toggle,
  close: peekKeys.close,
  expand: expansionKeys.expand,
  collapse: expansionKeys.collapse
} as const

/** Shortcuts, in `aria-keyshortcuts` syntax, for each action in {@link listKeys}. */
export type ListKeys = { readonly [Action in keyof typeof listKeys]: ReadonlyArray<string> }

/**
 * Options for {@link useList}. Pass the state the list shows, from `useSelection`, `usePeek` and
 * `useExpansion` or from objects of the same shape; leave one out to leave its behaviour and its
 * keys out. Pass the same objects on every render.
 */
export type UseListOptions = {
  selection?: Selection | undefined
  peek?: Peek | undefined
  /** Without it every group is expanded and its header only moves focus and selects. */
  expansion?: Expansion | undefined
  /** Replaces the keys of any action in {@link listKeys}; pass `[]` to turn an action off. */
  keys?: Partial<ListKeys> | undefined
}

type KeyDownProps = {
  'aria-keyshortcuts': string
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
}

/** Props for `ListRowLink`, the row's one focus target. `aria-expanded` is set while the list has a peek. */
export type ListRowLinkStateProps = RovingFocusItemProps &
  KeyDownProps & { 'aria-expanded'?: boolean }

/** What {@link useListRow} returns, one set of props per part of the row. */
export type ListRowState = {
  rowProps: { selected: boolean; peeked: boolean }
  linkProps: ListRowLinkStateProps
  /** Props for `ListRowPeek`: a press focuses the row, then toggles its peek. */
  peekTriggerProps: { 'aria-expanded': boolean; onClick: () => void }
}

/** Props for `ListGroupTrigger`, the group header's one focus target. */
export type ListGroupTriggerStateProps = RovingFocusItemProps &
  KeyDownProps & { 'aria-expanded'?: boolean; onClick?: () => void }

/** What {@link useListGroup} returns. */
export type ListGroupState = {
  groupProps: { expanded: boolean }
  triggerProps: ListGroupTriggerStateProps
}

/** Props for `ListPeek`. */
export type ListPeekStateProps = {
  open: boolean
  anchor: Element | null
  onOpenChange: (open: boolean, details: { event: Event }) => void
  ref: (element: HTMLDivElement | null) => void
}

/** What {@link useList} returns: the same object while its options stay the same. */
export type ListInstance = {
  /** Call `focus(value)` to move focus to a row or group header, such as after adding a row. */
  rovingFocus: RovingFocus
  getListProps: () => {
    ref: (element: HTMLElement | null) => void
    'data-roving-container': ''
    onFocus: (event: React.FocusEvent<HTMLElement>) => void
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  }
  /** Expands or collapses a group; collapsing it closes peek on a row inside it. */
  setExpanded: (value: string, expanded: boolean) => void
}

type ListCore = {
  selection: Selection | undefined
  peek: Peek | undefined
  expansion: Expansion | undefined
  setPeekElement: (element: HTMLDivElement | null) => void
  rowShortcuts: string
  groupShortcuts: string
  rowKeyDown: (value: string) => (event: React.KeyboardEvent<HTMLElement>) => void
  groupKeyDown: (
    value: string,
    values: ReadonlyArray<string>
  ) => (event: React.KeyboardEvent<HTMLElement>) => void
  findRow: (value: string) => Element | null
  contains: (target: Node) => boolean
  peekHasFocus: () => boolean
}

const cores = new WeakMap<ListInstance, ListCore>()

const rowSelector = '[data-slot="list-row"]'
const headerSelector = '[data-slot="list-group-header"]'
const linkSelector = '[data-slot="list-row-link"]'
const triggerSelector = '[data-slot="list-group-trigger"]'
const selectSelector = '[data-slot="list-row-select"]'
const addSelector = '[data-slot="list-group-add"]:not([disabled])'
const actionSelector = '[data-list-row-action]:not([disabled])'
const peekFocusSelector = "a[href], button:not([disabled]), input:not([disabled]), [tabindex='0']"

const noSelection: Pick<Selection, 'subscribe' | 'isSelected'> = {
  ...silentSource,
  isSelected: () => false
}
const noPeek: Pick<Peek, 'subscribe' | 'isPeeked' | 'getPeekValue'> = {
  ...silentSource,
  isPeeked: () => false,
  getPeekValue: () => null
}
const noExpansion: Pick<Expansion, 'subscribe' | 'isExpanded'> = {
  ...silentSource,
  isExpanded: () => true
}

function byValue(selector: string, value: string): string {
  return `${selector}[data-roving-value="${CSS.escape(value)}"]`
}

function groupOf(element: Element | null | undefined): Element | null {
  return element?.closest('[data-slot="list-group"]') ?? null
}

function siblingAction(target: EventTarget, step: 1 | -1): HTMLElement | undefined {
  if (!(target instanceof HTMLElement) || !target.matches(actionSelector)) {
    return undefined
  }
  const row = target.closest(rowSelector)
  const actions = Array.from(row?.querySelectorAll<HTMLElement>(actionSelector) ?? []).filter(
    (action) => action.closest(rowSelector) === row
  )
  return actions[actions.indexOf(target) + step]
}

function lineOf(element: Element): Element | null {
  return element.closest(`${rowSelector}, ${headerSelector}`)
}

function isOwn(event: React.KeyboardEvent<HTMLElement>): boolean {
  return event.target === event.currentTarget
}

function hasSelect(event: React.KeyboardEvent<HTMLElement>): boolean {
  return isOwn(event) && lineOf(event.currentTarget)?.querySelector(selectSelector) != null
}

function rovingValueOf(element: Element | null | undefined): string | undefined {
  return element instanceof HTMLElement ? element.dataset.rovingValue : undefined
}

const moves: ReadonlyArray<RovingFocusMove> = ['next', 'previous', 'first', 'last']

function shortcuts(...groups: ReadonlyArray<ReadonlyArray<string> | false>): string {
  return [...new Set(groups.flatMap((group) => (group === false ? [] : group)))].join(' ')
}

function coreOf(list: ListInstance): ListCore {
  const core = cores.get(list)
  if (core === undefined) {
    throw new Error('Pass the object useList returns.')
  }
  return core
}

function resolveKeys(serialized: string): ListKeys {
  const overrides: Partial<ListKeys> = JSON.parse(serialized)
  return { ...listKeys, ...overrides }
}

/**
 * Wires a `List`: makes it one tab stop and binds the {@link listKeys} to the selection, peek and
 * expansion you pass. It coordinates them: Esc closes peek before it clears the selection, an open
 * peek follows focus to the next row, and collapsing a group closes peek on a row inside it. It
 * holds only the active row, so it never renders again when the selection, peek or expansion
 * changes: render each row in its own component and call {@link useListRow} there, each group's
 * header with {@link useListGroup}, and `ListPeek` with {@link useListPeek}.
 */
export function useList({
  selection,
  peek,
  expansion,
  keys: keysOption
}: UseListOptions = {}): ListInstance {
  const rovingFocus = useRovingFocus()
  const serializedKeys = JSON.stringify(keysOption ?? {})
  const keys = React.useMemo(() => resolveKeys(serializedKeys), [serializedKeys])
  const [elements] = React.useState<{ root: HTMLElement | null; peek: HTMLDivElement | null }>(
    () => ({ root: null, peek: null })
  )

  return React.useMemo(() => {
    const containerRef = rovingFocus.getContainerProps().ref

    function peekTarget(): HTMLElement | null {
      return elements.peek?.querySelector<HTMLElement>(peekFocusSelector) ?? null
    }

    function followFocus(value: string | null) {
      if (value !== null && elements.root?.querySelector(byValue(linkSelector, value)) != null) {
        peek?.follow(value)
      }
    }

    function focusAndFollow(element: Element | null | undefined) {
      const value = rovingValueOf(element)
      if (value !== undefined) {
        followFocus(rovingFocus.focus(value))
      }
    }

    function setExpanded(value: string, expand: boolean) {
      if (expansion === undefined) {
        return
      }
      if (!expand) {
        const group = groupOf(elements.root?.querySelector(byValue(triggerSelector, value)))
        const holds = (rowValue: string | null | undefined) =>
          rowValue != null && group?.querySelector(byValue(linkSelector, rowValue)) != null
        if (holds(peek?.getPeekValue())) {
          peek?.close()
        }
        if (holds(rovingFocus.getActiveValue())) {
          rovingFocus.setActive(value)
        }
      }
      expansion.setExpanded(value, expand)
    }

    function moveBindings(from: string): ReadonlyArray<KeyBinding> {
      return moves.map((to) => ({
        keys: keys[to],
        when: isOwn,
        run: () => followFocus(rovingFocus.move(to, from))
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

    function rowTabTarget(event: React.KeyboardEvent<HTMLElement>): HTMLElement | null {
      return lineOf(event.currentTarget)?.querySelector<HTMLElement>(actionSelector) ?? peekTarget()
    }

    function addTarget(event: React.KeyboardEvent<HTMLElement>): HTMLElement | null {
      return lineOf(event.currentTarget)?.querySelector<HTMLElement>(addSelector) ?? null
    }

    const navKeys = [...keys.previous, ...keys.next, ...keys.first, ...keys.last]
    const closeKeys = (peek !== undefined || selection !== undefined) && keys.close

    function setRoot(element: HTMLElement | null) {
      elements.root = element
      containerRef(element)
    }

    const onListKeyDown = createKeyDownHandler([
      {
        keys: keys.action,
        when: (event) => siblingAction(event.target, 1) !== undefined,
        run: (event) => siblingAction(event.target, 1)?.focus()
      },
      {
        keys: keys.action.map((key) => `Shift+${key}`),
        when: (event) => siblingAction(event.target, -1) !== undefined,
        run: (event) => siblingAction(event.target, -1)?.focus()
      },
      {
        keys: keys.action,
        when: (event) =>
          event.target instanceof Element &&
          event.target.matches(actionSelector) &&
          peekTarget() !== null,
        run: () => peekTarget()?.focus()
      }
    ])

    const list: ListInstance = {
      rovingFocus,
      getListProps: () => ({
        ref: setRoot,
        'data-roving-container': '',
        onFocus: (event) => {
          if (event.target instanceof Element && event.target.matches(actionSelector)) {
            const value = rovingValueOf(
              event.target.closest(rowSelector)?.querySelector(linkSelector)
            )
            if (value !== undefined) {
              rovingFocus.setActive(value)
            }
          }
        },
        onKeyDown: onListKeyDown
      }),
      setExpanded
    }

    cores.set(list, {
      selection,
      peek,
      expansion,
      setPeekElement: (element) => {
        elements.peek = element
      },
      rowShortcuts: shortcuts(
        peek !== undefined && keys.peek,
        selection !== undefined && keys.select,
        navKeys,
        closeKeys
      ),
      groupShortcuts: shortcuts(
        expansion !== undefined && ['Enter', 'Space'],
        selection !== undefined && keys.select,
        expansion !== undefined && keys.collapse,
        expansion !== undefined && keys.expand,
        navKeys,
        closeKeys,
        keys.action
      ),
      rowKeyDown: (value) =>
        createKeyDownHandler([
          {
            keys: keys.peek,
            when: (event) => isOwn(event) && peek !== undefined,
            run: () => peek?.toggle(value)
          },
          {
            keys: keys.select,
            when: (event) => selection !== undefined && hasSelect(event),
            run: () => selection?.toggle([value])
          },
          {
            keys: keys.parent,
            when: (event) => isOwn(event) && groupOf(event.currentTarget) !== null,
            run: (event) =>
              focusAndFollow(groupOf(event.currentTarget)?.querySelector(triggerSelector))
          },
          ...moveBindings(value),
          ...closeBindings,
          {
            keys: keys.action,
            when: (event) => isOwn(event) && rowTabTarget(event) !== null,
            run: (event) => rowTabTarget(event)?.focus()
          }
        ]),
      groupKeyDown: (value, values) =>
        createKeyDownHandler([
          {
            keys: keys.select,
            when: (event) => selection !== undefined && hasSelect(event),
            run: () => selection?.toggle(values)
          },
          {
            keys: keys.expand,
            when: (event) => isOwn(event) && expansion !== undefined,
            run: (event) =>
              expansion?.isExpanded(value)
                ? focusAndFollow(groupOf(event.currentTarget)?.querySelector(linkSelector))
                : setExpanded(value, true)
          },
          {
            keys: keys.collapse,
            when: (event) => isOwn(event) && expansion !== undefined,
            run: () => setExpanded(value, false)
          },
          ...moveBindings(value),
          ...closeBindings,
          {
            keys: keys.action,
            when: (event) => isOwn(event) && addTarget(event) !== null,
            run: (event) => addTarget(event)?.focus()
          }
        ]),
      findRow: (value) =>
        elements.root?.querySelector(byValue(linkSelector, value))?.closest(rowSelector) ?? null,
      contains: (target) => elements.root?.contains(target) === true,
      peekHasFocus: () => elements.peek?.contains(document.activeElement) === true
    })
    return list
  }, [rovingFocus, elements, keys, selection, peek, expansion])
}

/**
 * Props for the parts of the row with `value`: `rowProps` for `ListRow`, `linkProps` for
 * `ListRowLink` and `peekTriggerProps` for `ListRowPeek`. Call it in the component that renders the
 * row; it renders again only when the row's selection, peek or tab stop changes. For `ListRowSelect`,
 * spread `useSelectionCheckbox(selection, [value])`.
 */
export function useListRow(list: ListInstance, value: string): ListRowState {
  const core = coreOf(list)
  const { selection, peek } = core
  const { rovingFocus } = list
  const selected = useIsSelected(selection ?? noSelection, value)
  const peeked = useIsPeeked(peek ?? noPeek, value)
  const item = useRovingItem(rovingFocus, value)
  return {
    rowProps: { selected, peeked },
    linkProps: {
      ...item,
      ...(peek === undefined ? {} : { 'aria-expanded': peeked }),
      'aria-keyshortcuts': core.rowShortcuts,
      onKeyDown: core.rowKeyDown(value)
    },
    peekTriggerProps: {
      'aria-expanded': peeked,
      onClick: () => {
        rovingFocus.focus(value)
        peek?.toggle(value)
      }
    }
  }
}

/**
 * Props for the group with `value`: `groupProps` for `ListGroup` and `triggerProps` for
 * `ListGroupTrigger`. `value` shares one namespace with the row values, so it must differ from each
 * of them; `values` are the group's selectable rows, which X on its header selects together. For
 * the header's `ListRowSelect`, spread `useSelectionCheckbox(selection, values)`.
 */
export function useListGroup(
  list: ListInstance,
  value: string,
  values: ReadonlyArray<string>
): ListGroupState {
  const core = coreOf(list)
  const { expansion } = core
  const expanded = useIsExpanded(expansion ?? noExpansion, value)
  const item = useRovingItem(list.rovingFocus, value)
  return {
    groupProps: { expanded },
    triggerProps: {
      ...item,
      ...(expansion === undefined
        ? {}
        : { 'aria-expanded': expanded, onClick: () => list.setExpanded(value, !expanded) }),
      'aria-keyshortcuts': core.groupShortcuts,
      onKeyDown: core.groupKeyDown(value, values)
    }
  }
}

/**
 * Props for `ListPeek`: open below the peeked row while it is in the list. A press outside the list
 * closes it, returning focus to the row when focus was inside the card. Call it in the component
 * that renders `ListPeek`, and read the peeked value there with `usePeekValue(peek)`.
 */
export function useListPeek(list: ListInstance): ListPeekStateProps {
  const core = coreOf(list)
  const { peek } = core
  const peekValue = usePeekValue(peek ?? noPeek)
  useStoreValue(core.expansion ?? silentSource, () => core.expansion?.getExpandedValues() ?? null)
  const [anchor, setAnchor] = React.useState<Element | null>(null)

  useIsoLayoutEffect(() => {
    const row = peekValue === null ? null : core.findRow(peekValue)
    setAnchor(row)
  })

  return {
    open: peekValue !== null && anchor !== null,
    anchor,
    ref: core.setPeekElement,
    onOpenChange: (open, details) => {
      const target = details.event.target
      if (open || (target instanceof Node && core.contains(target))) {
        return
      }
      if (peekValue !== null && core.peekHasFocus()) {
        list.rovingFocus.focus(peekValue)
      }
      peek?.close()
    }
  }
}
