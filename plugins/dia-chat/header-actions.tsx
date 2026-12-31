import { Button, Popover, PopoverContent, PopoverTrigger } from '@dia/renderer-plugin'
import type { HeaderAction } from '@dia-plugin/dia-layout/slots'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { RulerIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { BottomPanelToggle } from './bottom-panel'
import { RightPanelToggle } from './right-panel'
import { RailToggle } from './session-rail'
import { TranscriptWidthToggle } from './transcript-width-toggle'

function TranscriptWidthButton() {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label="Transcript width">
            <RulerIcon />
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" className="flex w-64 flex-col gap-2">
        <span className="text-xs font-medium text-foreground">Transcript width</span>
        <TranscriptWidthToggle />
        <span className="text-xs text-muted-foreground">Applies to every tab.</span>
      </PopoverContent>
    </Popover>
  )
}

const forThread =
  (draw: (paneId: PaneId) => ReactNode): HeaderAction['component'] =>
  ({ paneId }) =>
    paneId === undefined ? null : draw(paneId)

/**
 * The chat plugin's buttons in the header row, in the order they show: transcript width, session
 * details, bottom panel and right panel. Each draws nothing while no thread is in view. Add them to
 * `HeaderActionsSlot`.
 */
export const HEADER_ACTIONS: ReadonlyArray<HeaderAction> = [
  { id: 'transcript-width', order: 10, component: forThread(() => <TranscriptWidthButton />) },
  { id: 'session-rail', order: 20, component: forThread(() => <RailToggle />) },
  {
    id: 'bottom-panel',
    order: 30,
    component: forThread((paneId) => <BottomPanelToggle paneId={paneId} />)
  },
  {
    id: 'right-panel',
    order: 40,
    component: forThread((paneId) => <RightPanelToggle paneId={paneId} />)
  }
]
