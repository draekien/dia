import { matchesKey } from '@renderer/hooks/use-key-bindings'
import { type Subscribable, useControllableStore, useStoreValue } from '@renderer/hooks/use-store'
import * as React from 'react'

/** The keys the design rules give selection: X or Shift+Space toggles, Esc clears. */
export const selectionKeys = {
  toggle: ['X', 'Shift+Space'],
  clear: ['Escape']
} as const

/** Options for {@link useSelection}. */
export type UseSelectionOptions = {
  /** Pass with `onSelectedValuesChange` to control the selection. */
  selectedValues?: ReadonlyArray<string> | undefined
  defaultSelectedValues?: ReadonlyArray<string> | undefined
  onSelectedValuesChange?: ((values: ReadonlyArray<string>) => void) | undefined
}

/** Props for a checkbox that selects `values`, shaped for `Checkbox`. */
export type SelectionCheckboxProps = {
  checked: boolean
  indeterminate: boolean
  onCheckedChange: () => void
}

/**
 * What {@link useSelection} returns: the same object on every render. Its reads return the
 * selection at the moment they are called, so call them in handlers; in render, read it through
 * {@link useSelectedValues}, {@link useIsSelected} or {@link useSelectionCheckbox}, which render
 * again when it changes.
 */
export type Selection = Subscribable & {
  getSelectedValues: () => ReadonlyArray<string>
  isSelected: (value: string) => boolean
  /** Deselects `values` when all of them are selected; otherwise selects the ones that are not. */
  toggle: (values: ReadonlyArray<string>) => void
  clear: () => void
}

/**
 * Holds which values are selected, for a list, a table, a group of chips or any set of items. A
 * change renders again only the components that read a value it changed.
 */
export function useSelection({
  selectedValues,
  defaultSelectedValues = [],
  onSelectedValuesChange
}: UseSelectionOptions = {}): Selection {
  const store = useControllableStore({
    value: selectedValues,
    defaultValue: defaultSelectedValues,
    onChange: onSelectedValuesChange
  })

  return React.useMemo(() => {
    let cached: { values: ReadonlyArray<string>; set: ReadonlySet<string> } | null = null
    function selectedSet(): ReadonlySet<string> {
      const values = store.get()
      if (cached?.values !== values) {
        cached = { values, set: new Set(values) }
      }
      return cached.set
    }
    return {
      subscribe: store.subscribe,
      getSelectedValues: store.get,
      isSelected: (value) => selectedSet().has(value),
      toggle: (values) =>
        store.set((previous) => {
          const isSelected = previous === store.get() ? selectedSet() : new Set(previous)
          const toggled = new Set(values)
          return values.every((value) => isSelected.has(value))
            ? previous.filter((value) => !toggled.has(value))
            : [...previous, ...values.filter((value) => !isSelected.has(value))]
        }),
      clear: () => store.set([])
    }
  }, [store])
}

/** The selected values, rendering again when they change. */
export function useSelectedValues(
  selection: Pick<Selection, 'subscribe' | 'getSelectedValues'>
): ReadonlyArray<string> {
  return useStoreValue(selection, selection.getSelectedValues)
}

/** Whether `value` is selected, rendering again only when that changes. */
export function useIsSelected(
  selection: Pick<Selection, 'subscribe' | 'isSelected'>,
  value: string
): boolean {
  return useStoreValue(selection, () => selection.isSelected(value))
}

/**
 * Props for the checkbox that selects `values`: checked when every one is selected, indeterminate
 * when only some are. Renders again only when the number selected changes.
 */
export function useSelectionCheckbox(
  selection: Pick<Selection, 'subscribe' | 'isSelected' | 'toggle'>,
  values: ReadonlyArray<string>
): SelectionCheckboxProps {
  const count = useStoreValue(selection, () => {
    let selected = 0
    for (const value of values) {
      if (selection.isSelected(value)) {
        selected += 1
      }
    }
    return selected
  })
  return {
    checked: values.length > 0 && count === values.length,
    indeterminate: count > 0 && count < values.length,
    onCheckedChange: () => selection.toggle(values)
  }
}

/** Options for {@link useSelectionClear}. */
export type UseSelectionClearOptions = {
  onClear: () => void
  /** Replaces the keys that clear, in `aria-keyshortcuts` syntax; pass `[]` to bind none. */
  keys?: ReadonlyArray<string> | undefined
}

/** What {@link useSelectionClear} returns: spread it on a `SelectionBar`. */
export type SelectionClearProps = {
  onClear: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  clearShortcut: string | undefined
}

/**
 * Clears on Esc from any control inside the element you spread it on. A key press from a portalled
 * popup, such as the bar's menu, closes that popup and leaves the selection. While a tooltip is
 * open, the first Esc closes it and the next one clears. It clears even while a
 * disabled button has focus, so Esc still works while an action runs.
 */
export function useSelectionClear({
  onClear,
  keys = selectionKeys.clear
}: UseSelectionClearOptions): SelectionClearProps {
  return {
    onClear,
    clearShortcut: keys[0],
    onKeyDown: (event) => {
      const { target, currentTarget } = event
      if (
        !event.repeat &&
        target instanceof Node &&
        currentTarget.contains(target) &&
        keys.some((shortcut) => matchesKey(event, shortcut))
      ) {
        onClear()
      }
    }
  }
}
