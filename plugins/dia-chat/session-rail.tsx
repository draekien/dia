import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardAction,
  CardAside,
  CardFact,
  CardFacts,
  CardName,
  CardSubject,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  PluginBoundary,
  PluginFailed,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@dia/renderer-plugin'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { Effect } from 'effect'
import { EllipsisVerticalIcon, GalleryVerticalEndIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  endRailPeek,
  groupRailRows,
  hiddenRailAtom,
  holdRailPeek,
  type RailActionView,
  type RailCategory,
  type RailRowView,
  railCardActions,
  railPeekAtom,
  railPeekHeldAtom,
  railRowKey,
  railShownAtom,
  setRailCategoryHidden,
  setRailRowHidden,
  showAllRail,
  toggleRail
} from './session-rail-state'
import { RailActionsSlot, type RailConfirmation, RailRowsSlot } from './slots'

const TOGGLE_RAIL = 'Mod+Shift+B'

const insideRail = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-session-rail]') !== null

function useEndPeekOnOutsideFocus(peeking: boolean): void {
  const held = useAtomValue(railPeekHeldAtom)
  useHotkey('Escape', endRailPeek, {
    enabled: peeking,
    preventDefault: false,
    stopPropagation: false
  })
  useEffect(() => {
    if (!peeking || held) return
    const onOutside = (event: Event): void => {
      if (!insideRail(event.target)) endRailPeek()
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('focusin', onOutside)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('focusin', onOutside)
    }
  }, [peeking, held])
}

function Choice({
  label,
  checked,
  disabled,
  onChange
}: {
  readonly label: string
  readonly checked: boolean
  readonly disabled?: boolean
  readonly onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="flex h-7 cursor-default items-center gap-2 text-sm text-foreground has-data-disabled:text-muted-foreground"
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {label}
    </label>
  )
}

/**
 * The session rail's cards and rows for Settings: a checkbox per card, titled as on the rail, and,
 * for a card with two or more rows, a checkbox per row, labelled by its `name`, under it. Unchecking
 * hides that card or row on every pane; a row's checkbox is disabled while its card is unchecked.
 * The choice is saved app-wide.
 */
export function RailChecklist({
  rows
}: {
  readonly rows: ReadonlyArray<RailRowView>
}): React.JSX.Element {
  const hidden = useAtomValue(hiddenRailAtom)
  return (
    <div className="flex flex-col gap-3">
      {groupRailRows(rows).map((category) => {
        const categoryShown = !hidden.categories.includes(category.key)
        const [onlyRow] = category.rows
        if (category.rows.length === 1) {
          return (
            <Choice
              key={category.key}
              label={category.title}
              checked={categoryShown && !hidden.rows.includes(railRowKey(onlyRow))}
              onChange={(checked) => {
                setRailCategoryHidden(category, !checked)
                setRailRowHidden(onlyRow, !checked)
              }}
            />
          )
        }
        return (
          <div key={category.key} className="flex flex-col">
            <Choice
              label={category.title}
              checked={categoryShown}
              onChange={(checked) => setRailCategoryHidden(category, !checked)}
            />
            <div className="flex flex-col pl-6">
              {category.rows.map((row) => (
                <Choice
                  key={railRowKey(row)}
                  label={row.name}
                  checked={!hidden.rows.includes(railRowKey(row))}
                  disabled={!categoryShown}
                  onChange={(checked) => setRailRowHidden(row, !checked)}
                />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function RowFailed({
  row,
  error,
  retry
}: {
  readonly row: RailRowView
  readonly error: unknown
  readonly retry: () => void
}): React.JSX.Element {
  return (
    <CardFact
      label={row.name}
      className="h-auto items-start py-1 *:last:overflow-visible *:last:whitespace-normal"
    >
      <PluginFailed plugin={row.key.plugin} error={error} onRetry={retry} size="card" />
    </CardFact>
  )
}

interface Asked {
  readonly confirmation: RailConfirmation
  readonly action: RailActionView
  readonly open: boolean
}

const stillOffered = (actions: ReadonlyArray<RailActionView>, asker: RailActionView): boolean =>
  actions.some(
    (action) =>
      action.key.plugin === asker.key.plugin &&
      action.key.id === asker.key.id &&
      action.component === asker.component
  )

function CardActions({
  title,
  actions,
  paneId
}: {
  readonly title: string
  readonly actions: ReadonlyArray<RailActionView>
  readonly paneId: PaneId
}): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [asked, setAsked] = useState<Asked>()
  const trigger = useRef<HTMLButtonElement>(null)
  const open = asked?.open === true && stillOffered(actions, asked.action)
  const withdrawn = asked?.open === true && !open
  useEffect(() => {
    if (!withdrawn) return
    setAsked(undefined)
    Effect.runSync(Effect.logDebug('Dropped the confirmation of a removed rail action'))
  }, [withdrawn])
  const held = menuOpen || open
  useEffect(() => (held ? holdRailPeek() : undefined), [held])
  const label = `${title} actions`
  return (
    <CardAside className="-my-1">
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                ref={trigger}
                render={
                  <CardAction aria-label={label}>
                    <EllipsisVerticalIcon />
                  </CardAction>
                }
              />
            }
          />
          <TooltipContent side="bottom" align="end">
            {label}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent data-session-rail align="end" className="w-auto">
          <DropdownMenuGroup>
            {actions.map((action, index) => (
              <PluginBoundary
                key={`${action.key.plugin}.${action.key.id}`}
                plugin={action.key.plugin}
                at={RailActionsSlot.name}
                resetKey={action.component}
                fallback={() => null}
              >
                {index > 0 && <DropdownMenuSeparator className="first:hidden" />}
                <action.component
                  paneId={paneId}
                  confirm={(confirmation) => setAsked({ confirmation, action, open: true })}
                />
              </PluginBoundary>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setAsked((current) => current && { ...current, open: false })
        }}
      >
        <AlertDialogContent data-session-rail className="sm:max-w-md" finalFocus={trigger}>
          <AlertDialogHeader>
            <AlertDialogTitle>{asked?.confirmation.title}</AlertDialogTitle>
            <AlertDialogDescription>{asked?.confirmation.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => asked?.confirmation.onConfirm()}>
              {asked?.confirmation.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CardAside>
  )
}

function CategoryCard({
  category,
  rows,
  actions,
  paneId
}: {
  readonly category: RailCategory
  readonly rows: ReadonlyArray<RailRowView>
  readonly actions: ReadonlyArray<RailActionView>
  readonly paneId: PaneId
}): React.JSX.Element {
  const titleId = useId()
  return (
    <Card
      render={<section aria-labelledby={titleId} />}
      className="pointer-events-auto shrink-0 gap-0 rounded-xl bg-muted p-1 has-[[data-slot=card-facts]:empty]:hidden"
    >
      <CardSubject className="col-span-full! flex-row items-center justify-between rounded-lg bg-card px-3 py-2 inset-ring inset-ring-border">
        <CardName id={titleId}>{category.title}</CardName>
        {actions.length > 0 && (
          <CardActions title={category.title} actions={actions} paneId={paneId} />
        )}
      </CardSubject>
      <CardFacts layout="labelled" className="px-3 py-2">
        {rows.map((row) => (
          <PluginBoundary
            key={railRowKey(row)}
            plugin={row.key.plugin}
            at={RailRowsSlot.name}
            resetKey={row.component}
            fallback={(error, retry) => <RowFailed row={row} error={error} retry={retry} />}
          >
            <row.component paneId={paneId} />
          </PluginBoundary>
        ))}
      </CardFacts>
    </Card>
  )
}

function NothingToShow(): React.JSX.Element {
  return (
    <Empty
      role="status"
      className="pointer-events-auto flex-none rounded-xl border bg-card p-4 [[data-session-rail]:has([data-slot=card-facts]:not(:empty))_&]:hidden"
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
    <section className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-border bg-card py-2 pr-2 pl-3 text-xs text-muted-foreground">
      All cards hidden
      <Button variant="ghost" size="sm" onClick={showAllRail}>
        Show cards
      </Button>
    </section>
  )
}

/**
 * The session rail for `paneId`: one card per category of `rows`, in the order of each category's
 * first row, stacked at the top right of the nearest positioned ancestor, over whatever is beneath
 * them. A card shows the rows the user did not hide, and is hidden while none of them draws a fact;
 * while no card has a fact, the rail reads `Nothing to show yet`. Renders nothing while the rail is
 * off, or the cards do not fit and are not shown temporarily. A card that takes any of `actions`
 * draws a `⋮` menu of them at the right of its title. Render it inside the pane's
 * positioned container and size the transcript column with `useRailLayout`.
 */
export function SessionRail({
  paneId,
  rows,
  actions
}: {
  readonly paneId: PaneId
  readonly rows: ReadonlyArray<RailRowView>
  readonly actions: ReadonlyArray<RailActionView>
}): React.JSX.Element | null {
  const shown = useAtomValue(railShownAtom)
  const hidden = useAtomValue(hiddenRailAtom)
  const categories = groupRailRows(rows)
  if (!shown || categories.length === 0) return null
  const cards = categories
    .filter((category) => !hidden.categories.includes(category.key))
    .map((category) => ({
      category,
      rows: category.rows.filter((row) => !hidden.rows.includes(railRowKey(row))),
      actions: railCardActions(category, actions, hidden.rows)
    }))
    .filter((card) => card.rows.length > 0)
  return (
    <aside
      data-session-rail
      aria-label="Session details"
      className="pointer-events-none absolute top-4 right-4 bottom-4 z-20 flex w-72 animate-in flex-col gap-2 overflow-y-auto scrollbar-app duration-200 fade-in slide-in-from-right-2 motion-reduce:animate-none"
    >
      <h2 className="sr-only">Session details</h2>
      {cards.length === 0 ? (
        <AllCardsHidden />
      ) : (
        <>
          {cards.map((card) => (
            <CategoryCard
              key={`${paneId}|${card.category.key}`}
              category={card.category}
              rows={card.rows}
              actions={card.actions}
              paneId={paneId}
            />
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
            size="icon-sm"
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
