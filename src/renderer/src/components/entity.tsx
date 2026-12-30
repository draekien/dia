import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { Avatar, type AvatarProps } from '@renderer/components/avatar'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/**
 * In an abbreviated `ListRowFact` or a `ListRowMedia` only the media is drawn; screen readers
 * still read the name and description.
 */
export function Entity({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'entity' },
    props: mergeProps<'span'>(
      {
        className: cn('inline-flex min-w-0 items-center gap-related', className)
      },
      props
    )
  })
}

/**
 * An `Avatar` holding the entity's initials, or an `AvatarImage` and an `AvatarFallback`. Pass
 * `shape="square"` for a team or organisation. Hidden from screen readers, so `EntityName` carries
 * the name.
 */
export function EntityMedia({ size = 'lg', className, ...props }: AvatarProps): React.ReactElement {
  return (
    <Avatar
      size={size}
      className={cn('[&_img]:size-full [&_img]:object-cover', className)}
      {...props}
    />
  )
}

/** Always render it: the media is hidden from screen readers, so they read the entity from it. */
export function EntityName({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'entity-name', abbreviation: 'long' },
    props: mergeProps<'span'>(
      {
        className: cn('truncate', className)
      },
      props
    )
  })
}

/** One line after the name saying more about the entity; it truncates before the name does. */
export function EntityDescription({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'entity-description', abbreviation: 'long' },
    props: mergeProps<'span'>(
      {
        className: cn('min-w-0 grow basis-0 truncate text-muted-foreground', className)
      },
      props
    )
  })
}
