import { useAtomValue } from '@effect/atom-react'
import { useEffect } from 'react'
import {
  hiddenRailAtom,
  type RailRowView,
  railCategoryKey,
  railLayout,
  railOpenAtom,
  railRowKey,
  railShownAtom,
  recordRailFits
} from '../session-rail-state'

/**
 * {@link railLayout} for the visible pane, with the rail's open state read for you. Call it from
 * the component that owns the pane's transcript column, with the pane's content `width`
 * (`undefined` before the first measurement); it also tells the header toggle whether the cards fit.
 */
export function useRailLayout(
  width: number | undefined,
  columnMax: number
): { readonly fits: boolean; readonly shiftLeft: number } {
  const open = useAtomValue(railOpenAtom)
  const layout = railLayout({ width: width ?? 0, columnMax, open })
  useEffect(() => {
    if (width !== undefined) recordRailFits(layout.fits)
  }, [width, layout.fits])
  return layout
}

/** Whether `row` is on screen now: the rail is shown and neither the row nor its card is hidden. */
export function useRailRowShown(row: RailRowView): boolean {
  const shown = useAtomValue(railShownAtom)
  const hidden = useAtomValue(hiddenRailAtom)
  return (
    shown &&
    !hidden.categories.includes(railCategoryKey(row.category)) &&
    !hidden.rows.includes(railRowKey(row))
  )
}
