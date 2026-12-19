import { Avatar, type AvatarProps } from '@renderer/components/avatar'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/**
 * In an abbreviated `ListRowFact` or a `ListRowMedia` only the media is drawn; screen readers
 * still read the name and description.
 */
export function Entity({ className, ...props }: React.ComponentProps<'span'>): React.ReactElement {
  return (
    <span
      data-slot="entity"
      className={cn('inline-flex min-w-0 items-center gap-related', className)}
      {...props}
    />
  )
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
  className,
  ...props
}: React.ComponentProps<'span'>): React.ReactElement {
  return (
    <span
      data-slot="entity-name"
      data-abbreviation="long"
      className={cn('truncate', className)}
      {...props}
    />
  )
}

/** One line after the name saying more about the entity; it truncates before the name does. */
export function EntityDescription({
  className,
  ...props
}: React.ComponentProps<'span'>): React.ReactElement {
  return (
    <span
      data-slot="entity-description"
      data-abbreviation="long"
      className={cn('min-w-0 grow basis-0 truncate text-muted-foreground', className)}
      {...props}
    />
  )
}
