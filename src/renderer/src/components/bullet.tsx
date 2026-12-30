import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

const bulletClass = cn(
  'relative isolate inline-flex min-h-hit-min min-w-0 max-w-full items-center justify-start gap-related text-left text-xs outline-hidden data-[size=lg]:text-sm data-[size=lg]:**:data-[slot=avatar]:[--avatar-size:--spacing(6)] data-[size=lg]:**:data-[slot=bullet-media]:size-4',
  'before:absolute before:inset-y-0 before:-inset-x-1 before:-z-10 before:rounded-sm',
  '[&:is(button,a):not([data-slot=preview-card-trigger])]:hover:before:bg-state-hover [&:is(button,a):not([data-slot=preview-card-trigger])]:data-popup-open:before:bg-state-active',
  'focus-visible:before:outline-2 focus-visible:before:outline-foreground focus-visible:before:outline-solid',
  '[&:is(button,a)]:pointer-coarse:min-h-hit-coarse'
)

/** Props for {@link Bullet}. */
export type BulletProps = useRender.ComponentProps<'span'> & {
  size?: 'default' | 'lg'
}

/**
 * One fact on one line: `BulletMedia`, an `Avatar` or an `AvatarGroup`, and a `BulletLabel`, drawn
 * in the order they are written. Render it as a trigger, such as `render={<Menu.Trigger />}`, or as
 * a link to open something; a bullet that opens nothing looks the same as one that does.
 */
export function Bullet({
  render,
  size = 'default',
  className,
  ...props
}: BulletProps): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { size },
    props: mergeProps<'span'>({ className: cn(bulletClass, className) }, props)
  })
}

/** Props for {@link BulletMedia}. */
export type BulletMediaProps = useRender.ComponentProps<'span'> & {
  /** What the icon adds for screen readers, such as ", restricted"; omit it for an icon that repeats the label. */
  label?: string
}

/** One icon before or after the label. */
export function BulletMedia({
  label,
  render,
  className,
  children,
  ...props
}: BulletMediaProps): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'bullet-media' },
    props: mergeProps<'span'>(
      {
        className: cn(
          'flex size-3.5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-full',
          className
        ),
        children: (
          <>
            <span aria-hidden="true" className="contents">
              {children}
            </span>
            {label === undefined ? null : <span className="sr-only">{label}</span>}
          </>
        )
      },
      props
    )
  })
}

/**
 * The fact in words, such as "High". In a list, table or card part that abbreviates when narrow, it
 * moves to screen readers only and the media stays.
 */
export function BulletLabel({
  render,
  className,
  ...props
}: useRender.ComponentProps<'span'>): React.ReactElement {
  return useRender({
    defaultTagName: 'span',
    render,
    state: { slot: 'bullet-label', abbreviation: 'long' },
    props: mergeProps<'span'>(
      {
        className: cn('min-w-0 truncate', className)
      },
      props
    )
  })
}
