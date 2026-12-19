import { useAtomValue } from '@effect/atom-react'
import type { PaneId } from '@shared/domain/pane'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { GalleryVerticalEndIcon } from 'lucide-react'
import { useEffect, useId } from 'react'
import {
  endRailPeek,
  hiddenRailCardsAtom,
  type RailCardView,
  railCardKey,
  railPeekAtom,
  railShownAtom,
  setRailCardHidden,
  showAllRailCards,
  toggleRail
} from '../lib/session-rail'
import { PluginBoundary } from './plugin-boundary'
import { PluginFailed } from './plugin-failed'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

const TOGGLE_RAIL = 'Mod+Shift+B'

const insideRail = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-session-rail]') !== null

function useEndPeekOnOutsideFocus(peeking: boolean): void {
  useHotkey('Escape', endRailPeek, {
    enabled: peeking,
    preventDefault: false,
    stopPropagation: false
  })
  useEffect(() => {
    if (!peeking) return
    const onOutside = (event: Event): void => {
      if (!insideRail(event.target)) endRailPeek()
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('focusin', onOutside)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('focusin', onOutside)
    }
  }, [peeking])
}

function CardChoice({
  card,
  hidden
}: {
  readonly card: RailCardView
  readonly hidden: boolean
}): React.JSX.Element {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="flex h-7 cursor-default items-center gap-2 text-sm text-foreground"
    >
      <Checkbox
        id={id}
        checked={!hidden}
        onCheckedChange={(next) => setRailCardHidden(railCardKey(card), next !== true)}
      />
      {card.title}
    </label>
  )
}

/**
 * A checkbox for each of `cards`, in the order given, checked while the card is shown on the
 * session rail. Unchecking one hides that card on every pane; the choice is saved app-wide.
 * Render it in a settings page.
 */
export function RailCardChecklist({
  cards
}: {
  readonly cards: ReadonlyArray<RailCardView>
}): React.JSX.Element {
  const hidden = useAtomValue(hiddenRailCardsAtom)
  return (
    <div className="flex flex-col gap-1">
      {cards.map((card) => (
        <CardChoice
          key={railCardKey(card)}
          card={card}
          hidden={hidden.includes(railCardKey(card))}
        />
      ))}
    </div>
  )
}

function RailCardFrame({
  card,
  paneId
}: {
  readonly card: RailCardView
  readonly paneId: PaneId
}): React.JSX.Element {
  const titleId = useId()
  const Body = card.component
  return (
    <section
      aria-labelledby={titleId}
      className="pointer-events-auto flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm has-[[data-rail-card-body]:empty]:hidden"
    >
      <h2 id={titleId} className="text-xs font-medium text-muted-foreground">
        {card.title}
      </h2>
      <div data-rail-card-body>
        <PluginBoundary
          plugin={card.key.plugin}
          at="chat.railCards"
          resetKey={Body}
          fallback={(error, retry) => (
            <PluginFailed plugin={card.key.plugin} error={error} onRetry={retry} size="card" />
          )}
        >
          <Body paneId={paneId} />
        </PluginBoundary>
      </div>
    </section>
  )
}

function NothingToShow(): React.JSX.Element {
  return (
    <Empty
      role="status"
      className="pointer-events-auto flex-none rounded-lg border bg-card p-4 [[data-session-rail]:has([data-rail-card-body]:not(:empty))_&]:hidden"
    >
      <EmptyHeader>
        <EmptyTitle>Nothing to show yet</EmptyTitle>
        <EmptyDescription>Cards appear here as the agent works.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function AllCardsHidden(): React.JSX.Element {
  return (
    <section className="pointer-events-auto flex items-center justify-between gap-2 rounded-lg border border-border bg-card py-2 pr-2 pl-3 text-xs text-muted-foreground">
      All cards hidden
      <Button variant="ghost" size="xs" onClick={showAllRailCards}>
        Show cards
      </Button>
    </section>
  )
}

/**
 * The session rail for `paneId`: `cards`, in the order given, stacked at the top
 * right of the nearest positioned ancestor, over whatever is beneath them. A card whose body renders
 * nothing is hidden until the body has content; while no shown card has content, one card reads
 * `Nothing to show yet`. Renders nothing while
 * the rail is off or the cards do not fit and are not shown temporarily. Render it inside the
 * pane's positioned container and size the transcript column with `useRailLayout`.
 */
export function SessionRail({
  paneId,
  cards
}: {
  readonly paneId: PaneId
  readonly cards: ReadonlyArray<RailCardView>
}): React.JSX.Element | null {
  const shown = useAtomValue(railShownAtom)
  const hidden = useAtomValue(hiddenRailCardsAtom)
  const visible = cards.filter((card) => !hidden.includes(railCardKey(card)))
  if (!shown || cards.length === 0) return null
  return (
    <aside
      data-session-rail
      aria-label="Session details"
      className="pointer-events-none absolute top-4 right-4 bottom-4 z-20 flex w-72 animate-in flex-col gap-2 overflow-y-auto scrollbar-app duration-200 fade-in slide-in-from-right-2 motion-reduce:animate-none"
    >
      {visible.length === 0 ? (
        <AllCardsHidden />
      ) : (
        <>
          {visible.map((card) => (
            <RailCardFrame key={railCardKey(card)} card={card} paneId={paneId} />
          ))}
          <NothingToShow />
        </>
      )}
    </aside>
  )
}

/**
 * The content header's rail button, pressed while the cards are on screen, with the shortcut
 * Ctrl+Shift+B (⇧ ⌘ B on macOS). While the cards fit it turns the rail on or off; otherwise it shows the cards
 * over the transcript until focus returns to it. Render it in the header of a tab.
 */
export function RailToggle(): React.JSX.Element {
  const shown = useAtomValue(railShownAtom)
  useEndPeekOnOutsideFocus(useAtomValue(railPeekAtom))
  const format = useFormatForDisplay()
  useHotkey(TOGGLE_RAIL, toggleRail, { requireReset: true })
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            data-session-rail
            variant="ghost"
            size="icon-xs"
            aria-label="Session details"
            aria-pressed={shown}
            onClick={toggleRail}
          >
            <GalleryVerticalEndIcon />
          </Button>
        }
      />
      <TooltipContent side="bottom" align="end">
        Session details ({format(TOGGLE_RAIL)})
      </TooltipContent>
    </Tooltip>
  )
}
