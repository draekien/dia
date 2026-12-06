import type { PaneId } from '@shared/domain/pane'
import { useFormatForDisplay, useHotkey } from '@tanstack/react-hotkeys'
import { PanelRightIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  drawnRightPanelWidth,
  fitRightPanelWidth,
  RIGHT_PANEL_MIN_WIDTH,
  type RightPanelView,
  recordPanelsAvailable,
  resetRightPanelWidth,
  resizeRightPanel,
  rightPanelKey,
  selectRightPanel,
  shownPanel,
  TRANSCRIPT_MIN_WIDTH,
  toggleRightPanel,
  usePanelsAvailable,
  useRightPanel
} from '../lib/right-panel'
import { PluginBoundary } from './plugin-boundary'
import { PluginFailed } from './plugin-failed'
import { Button } from './ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from './ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

const KEY_STEP = 16
const SHIFT_KEY_STEP = 64

const TOGGLE_RIGHT_PANEL = 'Mod+Alt+B'

const shareToCssWidth = (share: number): string => `${share * 100}%`

function usePaneWidth(aside: HTMLElement | null): number {
  const [paneWidth, setPaneWidth] = useState(0)
  useLayoutEffect(() => {
    const pane = aside?.parentElement
    if (!pane) return
    const measure = () => setPaneWidth(pane.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [aside])
  return paneWidth
}

interface Drag {
  readonly pointerId: number
  readonly startX: number
  readonly startWidth: number
  readonly paneWidth: number
  readonly panel: HTMLElement
  width: number
}

function ResizeHandle({
  paneId,
  share,
  paneWidth
}: {
  readonly paneId: PaneId
  readonly share: number
  readonly paneWidth: number
}): React.JSX.Element {
  const drag = useRef<Drag | null>(null)
  const drawn = drawnRightPanelWidth(share, paneWidth)
  const maximum = fitRightPanelWidth(Number.POSITIVE_INFINITY, paneWidth)

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const panel = event.currentTarget.parentElement
    if (event.button !== 0 || drag.current || panel === null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
    const startWidth = panel.getBoundingClientRect().width
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      paneWidth,
      panel,
      width: startWidth
    }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    active.width = fitRightPanelWidth(
      active.startWidth + active.startX - event.clientX,
      active.paneWidth
    )
    active.panel.style.width = `${active.width}px`
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    drag.current = null
    active.panel.style.width = shareToCssWidth(share)
    if (active.width !== active.startWidth) {
      resizeRightPanel(paneId, active.width, active.paneWidth)
    }
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const stepSize = event.shiftKey ? SHIFT_KEY_STEP : KEY_STEP
    if (event.key === 'ArrowLeft') resizeRightPanel(paneId, drawn + stepSize, paneWidth)
    else if (event.key === 'ArrowRight') resizeRightPanel(paneId, drawn - stepSize, paneWidth)
    else if (event.key === 'End') resizeRightPanel(paneId, maximum, paneWidth)
    else if (event.key === 'Home') resetRightPanelWidth(paneId)
    else return
    event.preventDefault()
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA window-splitter pattern; <hr> cannot take focus or a value
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel"
      aria-valuenow={Math.round(drawn)}
      aria-valuemin={RIGHT_PANEL_MIN_WIDTH}
      aria-valuemax={Math.round(maximum)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={() => resetRightPanelWidth(paneId)}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 left-0 z-10 w-3 -translate-x-1/2 touch-none cursor-col-resize outline-hidden after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] after:-translate-x-1/2 hover:after:bg-border focus-visible:after:w-[3px] focus-visible:after:bg-ring"
    />
  )
}

/**
 * The borderless `Select` of `panels` titles a panel region's header shows when it has two or more
 * panels, with `shown` selected. Choosing a panel calls `onSelect` with its {@link rightPanelKey}.
 */
export function PanelSwitcher({
  panels,
  shown,
  onSelect
}: {
  readonly panels: ReadonlyArray<RightPanelView>
  readonly shown: RightPanelView
  readonly onSelect: (key: string) => void
}): React.JSX.Element {
  return (
    <Select
      value={rightPanelKey(shown)}
      onValueChange={(next) => {
        if (next !== null) onSelect(next)
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label="Panel"
        className="-ml-2 h-7 border-transparent px-2 text-xs font-medium shadow-none"
      >
        <SelectValue>{shown.title}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectGroup>
          {panels.map((panel) => (
            <SelectItem key={rightPanelKey(panel)} value={rightPanelKey(panel)}>
              {panel.title}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * The right panel region of the tab showing `paneId`: the panel the user chose among `panels`, in
 * the order given, with a header naming it (a switcher when there are two or more) and a drag
 * handle on its left edge. Renders nothing while the tab's panel is closed or `panels` is empty.
 * Render it as the last child of a flex row whose other child is the transcript area, and render
 * it whenever the tab's chat is shown: it tells the header toggle whether `panels` is empty.
 */
export function RightPanel({
  paneId,
  panels
}: {
  readonly paneId: PaneId
  readonly panels: ReadonlyArray<RightPanelView>
}): React.JSX.Element | null {
  const state = useRightPanel(paneId)
  const [aside, setAside] = useState<HTMLElement | null>(null)
  const paneWidth = usePaneWidth(aside)
  const available = panels.length > 0
  useEffect(() => recordPanelsAvailable(available), [available])
  useEffect(() => () => recordPanelsAvailable(false), [])
  const shown = shownPanel(panels, state.selected)
  if (!state.open || shown === undefined) return null
  const Body = shown.component
  return (
    <aside
      ref={setAside}
      aria-label={shown.title}
      style={{
        width: shareToCssWidth(state.share),
        minWidth: RIGHT_PANEL_MIN_WIDTH,
        maxWidth: `calc(100% - ${TRANSCRIPT_MIN_WIDTH}px)`
      }}
      className="relative flex shrink-0 flex-col border-l border-border bg-background"
    >
      <ResizeHandle paneId={paneId} share={state.share} paneWidth={paneWidth} />
      <header className="flex h-10 shrink-0 items-center border-b border-border px-3">
        {panels.length > 1 ? (
          <PanelSwitcher
            panels={panels}
            shown={shown}
            onSelect={(key) => selectRightPanel(paneId, key)}
          />
        ) : (
          <h2 className="truncate text-xs font-medium text-ink">{shown.title}</h2>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PluginBoundary
          plugin={shown.key.plugin}
          at="chat.panels"
          resetKey={Body}
          fallback={(error, retry) => (
            <PluginFailed plugin={shown.key.plugin} error={error} onRetry={retry} size="card" />
          )}
        >
          <Body paneId={paneId} />
        </PluginBoundary>
      </div>
    </aside>
  )
}

/**
 * The content header's right panel button for the tab showing `paneId`, pressed while that tab's
 * panel is open, with the shortcut Ctrl+Alt+B (⌥ ⌘ B on macOS). Renders nothing while the visible
 * tab has no panel. Render it in the header of a tab.
 */
export function RightPanelToggle({
  paneId
}: {
  readonly paneId: PaneId
}): React.JSX.Element | null {
  const available = usePanelsAvailable()
  const { open } = useRightPanel(paneId)
  const format = useFormatForDisplay()
  useHotkey(TOGGLE_RIGHT_PANEL, () => toggleRightPanel(paneId), {
    enabled: available,
    requireReset: true
  })
  if (!available) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Right panel"
            aria-pressed={open}
            onClick={() => toggleRightPanel(paneId)}
          >
            <PanelRightIcon />
          </Button>
        }
      />
      <TooltipContent side="bottom" align="end">
        Right panel ({format(TOGGLE_RIGHT_PANEL)})
      </TooltipContent>
    </Tooltip>
  )
}
