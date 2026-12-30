import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/**
 * A state's dot and name. Compose `StatusMedia`, then `StatusName`, then an optional
 * `StatusDescription`. In an abbreviated `ListRowFact` and in a `ListRowMedia` only the dot is
 * drawn, and the name and description are read by screen readers only.
 */
export function Status({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'status' },
    props: mergeProps<'span'>(
      {
        className: cn('inline-flex min-w-0 items-center gap-related', className)
      },
      props
    )
  })
}

const dotFill = {
  none: 'border-dashed text-muted-foreground',
  half: 'bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]',
  full: 'bg-current'
} as const

/** Props for {@link StatusMedia}. */
export type StatusMediaProps = Omit<useRender.ComponentProps<'span'>, 'children'> & {
  fill: keyof typeof dotFill
}

/** The state's dot. Hidden from screen readers, so `StatusName` must state the state. */
export function StatusMedia({
  fill,
  render,
  className,
  ...props
}: StatusMediaProps): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'status-media' },
    props: mergeProps<'span'>(
      {
        'aria-hidden': true,
        className: cn(
          'size-2.5 shrink-0 rounded-full border-(length:--status-media-ring) border-current',
          dotFill[fill],
          className
        )
      },
      props
    )
  })
}

/** The state's name, such as "In review". */
export function StatusName({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'status-name', abbreviation: 'long' },
    props: mergeProps<'span'>(
      {
        className: cn('truncate', className)
      },
      props
    )
  })
}

/** One line after the name saying more about the state, such as "since 3 Oct". */
export function StatusDescription({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'status-description', abbreviation: 'long' },
    props: mergeProps<'span'>(
      {
        className: cn('min-w-0 grow basis-0 truncate text-muted-foreground', className)
      },
      props
    )
  })
}
