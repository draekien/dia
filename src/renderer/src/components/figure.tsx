import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/** Props for {@link Figure}. */
export type FigureProps = Omit<useRender.ComponentProps<'data'>, 'children' | 'value'> & {
  value: number
  format?: Intl.NumberFormatOptions
  /** Pass one explicitly so server and browser render the same text. */
  locale?: Intl.LocalesArgument
}

/**
 * A number the caller compares down a list. In an abbreviated `ListRowFact` it switches to compact
 * notation, such as `$13K`.
 */
export function Figure({
  value,
  format,
  locale = 'en',
  render,
  className,
  ...props
}: FigureProps): React.ReactElement {
  const long = new Intl.NumberFormat(locale, format).format(value)
  const short = new Intl.NumberFormat(locale, { ...format, notation: 'compact' }).format(value)
  return useRender({
    defaultTagName: 'data',
    render,
    state: { slot: 'figure' },
    props: mergeProps<'data'>(
      {
        value: String(value),
        className: cn('ms-auto whitespace-nowrap tabular-nums', className),
        children: (
          <>
            <span data-abbreviation="long">{long}</span>
            <span data-abbreviation="short" aria-hidden="true" className="hidden">
              {short}
            </span>
          </>
        )
      },
      props
    )
  })
}
