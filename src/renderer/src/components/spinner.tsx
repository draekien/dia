import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/** Props for {@link Spinner}. */
export type SpinnerProps = Omit<useRender.ComponentProps<'span'>, 'children' | 'aria-hidden'>

/**
 * A ring that turns while work is in progress. Hidden from screen readers: announce the work in a
 * polite live region, or set `aria-busy` on the region it changes. Set its size and colour only;
 * the 2px ring width is fixed.
 */
export function Spinner({ render, className, ...props }: SpinnerProps): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'spinner' },
    props: mergeProps<'span'>(
      {
        className: cn(
          'relative block size-4 shrink-0 rounded-full border-2 border-current/25',
          className
        ),
        children: (
          <span className="absolute -inset-0.5 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
        )
      },
      props,
      { 'aria-hidden': true }
    )
  })
}
