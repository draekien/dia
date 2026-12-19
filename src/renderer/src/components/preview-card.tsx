import { PreviewCard as BasePreviewCard } from '@base-ui/react/preview-card'
import { Card, CardHoverOnly } from '@renderer/components/card'
import { cn } from '@renderer/lib/cn'
import type * as React from 'react'

/**
 * Rank 4: more about one value already on screen, in a hover card. Opens 300ms after the pointer
 * enters its trigger and closes as soon as it leaves. Every field in it must also appear in peek
 * and on the item's page.
 */
export function PreviewCard(props: BasePreviewCard.Root.Props): React.ReactElement {
  return <BasePreviewCard.Root {...props} />
}

/**
 * The value that opens its `PreviewCard` on hover. Not focusable by default, so a row stays one tab
 * stop; pass `tabIndex={0}` where no peek or link reaches the same fields, and the card then opens
 * on keyboard focus.
 */
export function PreviewCardTrigger({
  className,
  ...props
}: BasePreviewCard.Trigger.Props): React.ReactElement {
  return (
    <BasePreviewCard.Trigger
      data-slot="preview-card-trigger"
      delay={300}
      closeDelay={0}
      render={<span />}
      className={cn(
        "inline-flex min-h-6 min-w-6 max-w-full items-center justify-center [&[tabindex='0']]:pointer-coarse:min-h-hit-coarse [&[tabindex='0']]:pointer-coarse:min-w-hit-coarse",
        className
      )}
      {...props}
    />
  )
}

/** Props for {@link PreviewCardContent}. */
export type PreviewCardContentProps = BasePreviewCard.Popup.Props &
  Pick<BasePreviewCard.Positioner.Props, 'align' | 'side' | 'sideOffset' | 'collisionAvoidance'> &
  Pick<BasePreviewCard.Portal.Props, 'container'>

/**
 * The card, composed of `Card` parts such as `CardSubject`, `CardFacts` and `CardFooter`. It may
 * hold links; `CardAction` and a `CardDescription` with `more` throw inside it. It renders into
 * `<body>` unless `container` names another element, such as a scaled or panned canvas the card
 * must move with. A click inside it does not reach the trigger's ancestors, so it never activates
 * the row link around the trigger.
 */
export function PreviewCardContent({
  align = 'start',
  side = 'bottom',
  sideOffset = 4,
  collisionAvoidance,
  container,
  className,
  onClick,
  children,
  ...props
}: PreviewCardContentProps): React.ReactElement {
  return (
    <BasePreviewCard.Portal container={container}>
      <BasePreviewCard.Positioner
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionAvoidance={collisionAvoidance}
        className="z-popover"
      >
        <BasePreviewCard.Popup
          data-slot="preview-card-content"
          render={<Card />}
          className={cn(
            'w-60 origin-(--transform-origin) bg-popover **:data-[slot=card-description]:whitespace-normal **:data-[slot=card-name]:line-clamp-none **:data-[slot=card-name]:font-medium **:data-[slot=card-name]:text-sm text-popover-foreground shadow-popover transition-[opacity,scale] duration-quick ease-out data-ending-style:opacity-0 data-ending-style:duration-0 data-starting-style:scale-(--preview-card-enter-scale) data-starting-style:opacity-0 motion-reduce:transition-none',
            className
          )}
          onClick={(event) => {
            event.stopPropagation()
            onClick?.(event)
          }}
          {...props}
        >
          <CardHoverOnly>{children}</CardHoverOnly>
        </BasePreviewCard.Popup>
      </BasePreviewCard.Positioner>
    </BasePreviewCard.Portal>
  )
}
