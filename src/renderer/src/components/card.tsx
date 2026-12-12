import { Collapsible } from '@base-ui/react/collapsible'
import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { Bullet, BulletLabel, BulletMedia } from '@renderer/components/bullet'
import { cn } from '@renderer/lib/cn'
import * as React from 'react'

const cardClass = cn(
  'group/card @container relative isolate grid min-w-0 grid-cols-1 content-start gap-related rounded-lg bg-card p-3 inset-ring inset-ring-border text-card-foreground text-sm',
  '*:col-span-full has-data-[slot=card-aside]:grid-cols-[minmax(50%,1fr)_auto]',
  '*:data-[slot=card-aside]:col-[2] *:data-[slot=card-aside]:row-[1]',
  '[--card-aside-offset:calc(var(--card-media-height)+--spacing(5.5)*9/16-(--spacing(2.75)))] has-data-[slot=card-media]:*:data-[slot=card-aside]:mt-(--card-aside-offset) has-data-[slot=card-media]:*:data-[slot=card-aside]:pt-1 [&:has(>[data-slot=card-subject]>[data-slot=avatar])]:[--card-aside-offset:calc(var(--card-media-width)/3+--spacing(5.5)/3-(--spacing(2.75)))] not-has-data-[slot=card-id]:not-has-data-[slot=card-media]:*:self-baseline',
  'has-data-[slot=card-aside]:*:not-data-[slot=card-aside]:first:col-[1] [&>[data-slot=card-aside]:first-child+*]:col-[1]',
  'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-lg',
  'has-data-[slot=card-link]:hover:before:bg-foreground/4',
  'has-[[data-slot=card-link]:focus-visible]:before:bg-foreground/4 has-[[data-slot=card-link]:focus-visible]:inset-ring has-[[data-slot=card-link]:focus-visible]:inset-ring-ring/40'
)

/**
 * One record or one figure in a container. A `CardAside` placed anywhere among the children takes the
 * top right; without one, every part spans the card.
 */
export function Card({
  render,
  className,
  ...props
}: useRender.ComponentProps<'div'>): React.ReactElement {
  const nameId = React.useId()
  const element = useRender({
    defaultTagName: 'div',
    render,
    props: mergeProps<'div'>({ className: cn(cardClass, className) }, props)
  })
  return <NameIdContext value={nameId}>{element}</NameIdContext>
}

const NameIdContext = React.createContext<string | undefined>(undefined)

/**
 * An optional `CardMedia`, then `CardId`, `CardName` and `CardDescription`, in that order. On a card
 * whose subject is one person, place an `Avatar` after `CardMedia` in place of `CardId`.
 */
export function CardSubject({
  className,
  ...props
}: React.ComponentProps<'div'>): React.ReactElement {
  return (
    <div
      data-slot="card-subject"
      className={cn(
        'flex min-w-0 flex-col *:data-[slot=card-media]:mb-related',
        '*:data-[slot=avatar]:mb-related *:data-[slot=avatar]:text-xs *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-card *:data-[slot=avatar]:[--avatar-size:--spacing(10)]',
        '[&>[data-slot=card-media]+[data-slot=avatar]]:-mt-7 [&:has(>[data-slot=avatar])>[data-slot=card-media]]:aspect-3/1 [&:has(>[data-slot=avatar])>[data-slot=card-media]>*]:hidden',
        className
      )}
      {...props}
    />
  )
}

const HoverOnlyContext = React.createContext(false)

/**
 * Holds a hover card's content. Inside it, `CardAction` and a `CardDescription` with `more` throw, because a hover card
 * closes as the pointer leaves it and holds no control but a link.
 */
export function CardHoverOnly({ children }: { children: React.ReactNode }): React.ReactElement {
  return <HoverOnlyContext value={true}>{children}</HoverOnlyContext>
}

function useRefuseInHoverCard(part: string) {
  if (React.use(HoverOnlyContext)) {
    throw new Error(
      `${part} cannot render inside a hover card, because the card closes as the pointer leaves it. Move the control to the card or row on the page, and keep only links in the hover card.`
    )
  }
}

const actionsGap = 'gap-run pointer-coarse:gap-hit-coarse-gap'

const revealedActions =
  'grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-quick ease-out group-hover/card:grid-cols-[1fr] group-hover/card:opacity-100 group-focus-within/card:grid-cols-[1fr] group-focus-within/card:opacity-100 has-data-popup-open:grid-cols-[1fr] has-data-popup-open:opacity-100 pointer-coarse:grid-cols-[1fr] pointer-coarse:opacity-100 motion-reduce:transition-none'

/** Props for {@link CardAside}. */
export type CardAsideProps = React.ComponentProps<'div'> & {
  /**
   * At most two `CardAction`s, then a ⋮ menu holding the rest. They mount twice: a hidden, inert
   * copy reserves their width, so each menu or tooltip root exists twice.
   */
  actions?: React.ReactNode
}

/**
 * The top right of the card. `children` always show: a change, a status word or an icon. `actions`
 * show while the pointer is over the card, focus is inside it or its menu is open, and always on a
 * touch screen.
 */
export function CardAside({
  actions,
  className,
  children,
  ...props
}: CardAsideProps): React.ReactElement {
  const hasChildren = children !== undefined && children !== null && children !== false
  const gap = hasChildren ? 'ps-related' : null
  const shown = !hasChildren ? null : (
    <div
      className={cn(
        'flex min-h-hit-min min-w-0 max-w-(--card-aside-max) items-center justify-end',
        '[&>a]:inline-flex [&>a]:min-h-hit-min [&>a]:whitespace-nowrap [&>a]:text-xs [&>a]:items-center [&>a]:rounded-sm [&>a]:font-medium [&>a]:hover:underline [&>a]:hover:underline-offset-2 [&>a]:focus-visible:outline-2 [&>a]:focus-visible:outline-ring'
      )}
    >
      {children}
    </div>
  )
  const hasActions = actions !== undefined && actions !== null && actions !== false
  return (
    <div
      data-slot="card-aside"
      className={cn(
        'pointer-events-none relative z-raised grid min-h-hit-min min-w-0 text-end',
        className
      )}
      {...props}
    >
      {hasActions ? (
        <div
          aria-hidden="true"
          inert
          className="invisible col-start-1 row-start-1 flex min-w-0 items-start"
        >
          {shown}
          <div className={cn('flex shrink-0', actionsGap, gap)}>{actions}</div>
        </div>
      ) : null}
      <div className="col-start-1 row-start-1 flex min-w-0 items-start justify-end *:pointer-events-auto">
        {shown}
        {hasActions ? (
          <div className={revealedActions}>
            <div
              className={cn(
                'flex min-w-0 overflow-clip pointer-coarse:overflow-visible',
                actionsGap,
                gap
              )}
            >
              {actions}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/**
 * A button in `CardAside`: one icon, named by `aria-label` and a tooltip, or one short word. Pass it as
 * a Base UI trigger's `render` to open a menu or a tooltip.
 */
export function CardAction({
  className,
  type = 'button',
  ...props
}: React.ComponentProps<'button'>): React.ReactElement {
  useRefuseInHoverCard('CardAction')
  return (
    <button
      data-slot="card-action"
      type={type}
      className={cn(
        'relative inline-flex h-hit-min min-w-hit-min shrink-0 cursor-pointer items-center justify-center rounded-sm px-1.5 font-medium text-muted-foreground text-xs hover:bg-foreground/7 hover:text-foreground has-[>svg:only-child]:px-0 [&>svg]:size-4',
        'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
        'pointer-coarse:after:absolute pointer-coarse:after:-inset-hit-outset',
        className
      )}
      {...props}
    />
  )
}

const iconSlot = 'inline-flex size-4 shrink-0 items-center justify-center *:size-4'

function ImageIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <circle cx="6" cy="6.5" r="1" />
      <path d="m2.5 11.5 3.5-3.5 2.5 2.5 2-2 3 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const mediaClass =
  '-mx-2.75 -mt-2.75 aspect-video w-(--card-media-bleed) max-w-none shrink-0 rounded-t-(--card-media-radius) border-border border-b bg-muted [--card-media-radius:calc(var(--radius-lg)-1px)] [--card-media-bleed:calc(var(--card-media-width)+--spacing(5.5))]'

/** Props for {@link CardMedia}. */
export type CardMediaProps = Omit<React.HTMLAttributes<HTMLElement>, 'children'> & {
  /** Replaces the image icon in the empty box. */
  icon?: React.ReactNode
} & (
    | {
        kind: 'picture'
        src: string
        /** Empty by default, because the name below the picture names the record. */
        alt?: string
      }
    | {
        kind: 'missing'
        /** `"No picture"` when the record has none; `"Hidden"` when the caller may not see it. */
        reason: 'No picture' | 'Hidden'
      }
  )

function MediaBox({
  reason,
  icon,
  className,
  attrs
}: {
  reason: 'No picture' | 'Hidden' | 'Unavailable'
  icon: React.ReactNode
  className: string | undefined
  attrs: React.HTMLAttributes<HTMLElement>
}) {
  return (
    <div
      {...attrs}
      data-slot="card-media"
      className={cn(
        mediaClass,
        'flex flex-col items-center justify-center gap-related text-muted-foreground text-xs',
        className
      )}
    >
      <span className={iconSlot}>{icon ?? <ImageIcon />}</span>
      <CardMissing>{reason}</CardMissing>
    </div>
  )
}

/**
 * The picture a caller recognises the record by, first in `CardSubject`. A picture that fails to load
 * draws the same empty box as `kind="missing"`, so every card in a run starts its ID at the same
 * height. On a person card an empty box draws a blank banner, because the avatar names the person.
 */
export function CardMedia(props: CardMediaProps): React.ReactElement {
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)
  if (props.kind === 'missing') {
    const { kind, reason, icon, className, ...attrs } = props
    return <MediaBox reason={reason} icon={icon} className={className} attrs={attrs} />
  }
  const { kind, src, alt = '', icon, className, ...attrs } = props
  if (failedSrc === src) {
    return <MediaBox reason="Unavailable" icon={icon} className={className} attrs={attrs} />
  }
  return (
    <img
      {...attrs}
      data-slot="card-media"
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      ref={(node) => {
        if (node?.complete && node.naturalWidth === 0) setFailedSrc(src)
      }}
      onError={() => setFailedSrc(src)}
      className={cn(mediaClass, 'object-cover', className)}
    />
  )
}

/** The record's ID. */
export function CardId({ className, ...props }: React.ComponentProps<'span'>): React.ReactElement {
  return (
    <span
      data-slot="card-id"
      className={cn('font-medium text-muted-foreground text-xs tabular-nums', className)}
      {...props}
    />
  )
}

/**
 * The record's name; it holds the `CardLink`. Its text describes `CardDescription`'s "more" button,
 * so a screen reader tells each card's button apart.
 */
export function CardName({
  className,
  children,
  ...props
}: React.ComponentProps<'h3'>): React.ReactElement {
  const nameId = React.use(NameIdContext)
  return (
    <h3
      data-slot="card-name"
      dir="auto"
      className={cn('line-clamp-2 wrap-break-word font-semibold text-base leading-6', className)}
      {...props}
    >
      <span id={nameId}>{children}</span>
    </h3>
  )
}

/** Props for {@link CardDescription}. */
export type CardDescriptionProps = React.ComponentProps<'p'> & {
  /**
   * Content read on some visits, such as a summary. Find in page opens it. Throws inside
   * `CardHoverOnly`.
   */
  more?: React.ReactNode
}

const descriptionClass = 'text-muted-foreground text-xs'

/** One line after the name. */
export function CardDescription({
  more,
  className,
  ...props
}: CardDescriptionProps): React.ReactElement {
  if (more == null || more === false || more === true || more === '') {
    return (
      <p
        data-slot="card-description"
        dir="auto"
        className={cn('truncate', descriptionClass, className)}
        {...props}
      />
    )
  }
  return <DescriptionWithMore more={more} className={className} {...props} />
}

function DescriptionWithMore({
  more,
  className,
  children,
  ...props
}: CardDescriptionProps): React.ReactElement {
  useRefuseInHoverCard("CardDescription's more")
  const [open, setOpen] = React.useState(false)
  const nameId = React.use(NameIdContext)
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="group/more flex min-w-0 flex-col"
    >
      <p
        data-slot="card-description"
        dir="auto"
        className={cn(
          'flex min-w-0 items-baseline gap-related group-data-open/more:block',
          descriptionClass,
          className
        )}
        {...props}
      >
        <span className="truncate group-data-open/more:whitespace-normal">{children}</span>
        <Collapsible.Trigger
          aria-describedby={nameId}
          className="relative z-raised -mb-2 inline-flex min-h-hit-min min-w-hit-min shrink-0 cursor-pointer items-start justify-center rounded-sm font-medium text-foreground underline decoration-foreground/25 underline-offset-2 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-ring group-data-open/more:ms-related pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-top-3.5 pointer-coarse:after:bottom-0"
        >
          {open ? 'less' : 'more'}
        </Collapsible.Trigger>
      </p>
      <Collapsible.Panel
        dir="auto"
        hiddenUntilFound
        className={cn('relative z-raised wrap-break-word pt-1', descriptionClass)}
      >
        {more}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

/**
 * The link to the record's own page, inside `CardName`. Its hit area covers the card, so a click
 * anywhere on the card except a control follows it.
 */
export function CardLink({ className, ...props }: React.ComponentProps<'a'>): React.ReactElement {
  return (
    <a
      data-slot="card-link"
      className={cn(
        'outline-hidden after:absolute after:inset-0 after:rounded-lg hover:underline hover:underline-offset-2',
        className
      )}
      {...props}
    />
  )
}

const FactsLayoutContext = React.createContext<'row' | 'labelled' | 'bullets'>('row')

/** Props for {@link CardFacts}. */
export type CardFactsProps = React.ComponentProps<'dl'> & {
  /**
   * `"row"` and `"bullets"` hide each label from sight and leave it to screen readers, so the value
   * names itself, such as "4 open records". Use `"labelled"` when the label is the information, such
   * as the months of two compared figures.
   */
  layout?: 'row' | 'labelled' | 'bullets'
}

const factsLayoutClass = {
  row: 'flex min-w-0 items-center gap-x-related text-xs',
  bullets: 'flex min-w-0 flex-col',
  labelled: 'grid grid-cols-[max-content_minmax(0,1fr)] gap-x-related gap-y-run'
} as const

/** The facts the surface compares, as `CardFact`s. */
export function CardFacts({
  layout = 'row',
  className,
  ...props
}: CardFactsProps): React.ReactElement {
  return (
    <FactsLayoutContext.Provider value={layout}>
      <dl data-slot="card-facts" className={cn(factsLayoutClass[layout], className)} {...props} />
    </FactsLayoutContext.Provider>
  )
}

const abbreviateClass =
  'min-w-0 @max-card-abbreviate:**:data-[abbreviation=long]:sr-only @max-card-abbreviate:**:data-[abbreviation=short]:inline'

const narrowClass = {
  keep: 'shrink-0',
  abbreviate: abbreviateClass,
  hide: `${abbreviateClass} shrink-0 @max-card-hide:hidden`
} as const

/** Props for {@link CardFact}. */
export type CardFactProps = Omit<React.ComponentProps<'div'>, 'children'> & {
  /** The property's name; screen readers read it in `row` and `bullets`. */
  label: string
  /**
   * In a row, a narrow card abbreviates a fact marked `"abbreviate"` or `"hide"`, and a narrower one
   * drops a fact marked `"hide"`; the record's page still shows it. Plain text abbreviates only with
   * `data-abbreviation` on its long and short forms; status, entity, figure and relative time have it.
   */
  narrow?: keyof typeof narrowClass
  /** In `bullets`, the icon before the value. */
  icon?: React.ReactNode
  /** One status, entity, figure or relative time, or text. */
  children: React.ReactNode
}

/** One fact about the subject, named by `label`. */
export function CardFact({
  label,
  narrow = 'keep',
  icon,
  className,
  children,
  ...props
}: CardFactProps): React.ReactElement {
  const layout = React.use(FactsLayoutContext)
  if (layout === 'bullets') {
    return (
      <div data-slot="card-fact" className={cn('flex min-w-0', className)} {...props}>
        <dt className="sr-only">{label}</dt>
        <dd className="flex min-w-0">
          <Bullet size="lg">
            {icon === undefined ? null : <BulletMedia>{icon}</BulletMedia>}
            <BulletLabel>{children}</BulletLabel>
          </Bullet>
        </dd>
      </div>
    )
  }
  const value =
    typeof children === 'string' ? <span className="truncate">{children}</span> : children
  return (
    <div
      data-slot="card-fact"
      className={cn(
        layout === 'row'
          ? cn('flex min-h-hit-min items-center', narrowClass[narrow])
          : 'col-span-2 grid h-hit-min grid-cols-subgrid items-center *:last:overflow-clip *:last:whitespace-nowrap',
        className
      )}
      {...props}
    >
      <dt className={layout === 'row' ? 'sr-only' : 'text-muted-foreground text-xs'}>{label}</dt>
      <dd className="flex min-w-0">{value}</dd>
    </div>
  )
}

/**
 * The last part of the card: one line about the record, such as when it last changed. It throws on a
 * link or a button among its children, which belong in `CardAside`.
 */
export function CardFooter({
  className,
  children,
  ...props
}: React.ComponentProps<'div'>): React.ReactElement {
  const hasAction = React.Children.toArray(children).some(
    (child) =>
      React.isValidElement(child) &&
      (child.type === 'a' ||
        child.type === 'button' ||
        child.type === CardAction ||
        child.type === CardLink)
  )
  if (hasAction) {
    throw new Error(
      "CardFooter cannot hold an action, because a card's actions show at its top right. Move the link or button to CardAside."
    )
  }
  return (
    <div
      data-slot="card-footer"
      className={cn('min-w-0 truncate text-muted-foreground text-xs leading-6', className)}
      {...props}
    >
      {children}
    </div>
  )
}

/** A value that failed to load, or that the caller may not see, in its slot. */
export function CardMissing({ children }: { children: string }): React.ReactElement {
  return <span className="text-muted-foreground">{children}</span>
}
