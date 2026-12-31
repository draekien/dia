import {
  Button,
  cn,
  FactLine,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useServiceAtom
} from '@dia/renderer-plugin'
import type { CompactionFailure, ContextUsage } from '@dia-plugin/dia-agent-adapters/session'
import { lastUserText } from '@dia-plugin/dia-run-events/chat'
import { NO_SUMMARIES, RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { LayersMinusIcon } from 'lucide-react'
import {
  contextColor,
  contextPercent,
  contextTokensExact,
  contextTokensLine
} from './context-meter'
import { paneSendAtom } from './pane-chat-atoms'
import { sendModeAtom } from './preferences'
import { usePaneChat } from './use-pane-chat'

function CompactButton({
  running,
  compacting,
  onCompact
}: {
  running: boolean
  compacting: boolean
  onCompact: () => void
}): React.JSX.Element {
  const blocked = running && !compacting
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn('shrink-0', blocked && 'opacity-50')}
            aria-label="Compact conversation"
            aria-busy={compacting || undefined}
            aria-disabled={blocked || compacting || undefined}
            onClick={blocked || compacting ? undefined : onCompact}
          >
            {compacting ? <Spinner /> : <LayersMinusIcon />}
          </Button>
        }
      />
      <TooltipContent>
        {blocked ? 'Available when this turn ends' : 'Compact conversation'}
      </TooltipContent>
    </Tooltip>
  )
}

function Meter({ usage, colour }: { usage: ContextUsage; colour: string }): React.JSX.Element {
  const percent = contextPercent(usage)
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot take the computed fill colour */}
      <div
        role="meter"
        aria-label="Context used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% of context used, ${contextTokensLine(usage)}`}
        className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-border"
      >
        <div
          className="h-full rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none"
          style={{ width: `${percent}%`, backgroundColor: colour }}
        />
      </div>
      <span className="shrink-0 font-medium tabular-nums" title={contextTokensExact(usage)}>
        {percent}%
      </span>
    </>
  )
}

/** The Context row's id within the chat plugin; its rail key is `dia-chat.context`. */
export const CONTEXT_ROW_ID = 'context'

/** The slash command that compacts the conversation. */
export const COMPACT_COMMAND = '/compact'

/**
 * The context usage facts of the session rail's Context row: a `Context` line with a meter of
 * `usage` coloured by {@link contextColor}, the share used and a Compact button that calls
 * `onCompact`, then a `Compaction` line with why the last compaction did not run. Pass `usage`
 * null before the first reading, `failure` for the last compaction that did not run, `compacting`
 * while a `/compact` turn runs, and `running` while any other turn runs, which disables Compact.
 * Renders nothing while there is neither a reading nor a failure.
 */
export function ContextUsageView({
  usage,
  failure,
  compacting,
  running,
  onCompact
}: {
  usage: ContextUsage | null
  failure: CompactionFailure | null
  compacting: boolean
  running: boolean
  onCompact: () => void
}): React.JSX.Element | null {
  if (usage === null && failure === null) return null
  const failed = failure?.reason === 'failed'
  const colour =
    usage === null || compacting ? 'var(--muted-foreground)' : contextColor(usage, failed)
  return (
    <>
      <FactLine label="Context">
        {usage === null ? <span className="flex-1" /> : <Meter usage={usage} colour={colour} />}
        <CompactButton running={running} compacting={compacting} onCompact={onCompact} />
      </FactLine>
      {failure !== null && (
        <FactLine label="Compaction" title={failure.message}>
          <span
            role="status"
            className={cn('truncate', failed ? 'text-destructive' : 'text-muted-foreground')}
          >
            {failure.message}
          </span>
        </FactLine>
      )}
    </>
  )
}

/**
 * The session rail's Context row for `paneId`: the facts of {@link ContextUsageView} for the
 * pane's context usage. Add it to `RailRowsSlot` with `addEntry`.
 */
export function ContextRow({ paneId }: { readonly paneId: PaneId }): React.JSX.Element | null {
  const chat = usePaneChat(paneId)
  const usage =
    useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES).get(paneId)
      ?.contextUsage ?? null
  const sendMessage = useAtomSet(paneSendAtom(paneId))
  const sendMode = useAtomValue(sendModeAtom)
  const compacting = chat.isLoading && lastUserText(chat)?.trim().split(/\s/)[0] === COMPACT_COMMAND
  return (
    <ContextUsageView
      usage={usage}
      failure={chat.compactionFailure}
      compacting={compacting}
      running={chat.isLoading}
      onCompact={() => sendMessage({ text: COMPACT_COMMAND, mode: sendMode })}
    />
  )
}
