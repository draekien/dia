import {
  Button,
  Figure,
  formatElapsed,
  List,
  ListRow,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  Status,
  StatusMedia,
  StatusName,
  useWorkspace
} from '@dia/renderer-plugin'
import type { PaneId } from '@shared/domain/pane'
import { tabOf } from '@shared/domain/workspace'
import { Result } from 'effect'
import { ChevronLeft } from 'lucide-react'
import { useId } from 'react'
import { useShownSubagent } from './hooks/use-shown-subagent'
import { Markdown } from './markdown'
import { PaneDirectoryContext } from './pane-directory'
import { PaneIdContext } from './pane-id'
import {
  anySubagentRunning,
  SUBAGENT_STATUS_NAME,
  type Subagent,
  type SubagentStatus,
  subagentsIn,
  toolNoun
} from './subagents'
import { PartView } from './transcript-parts'
import { useElapsedClock } from './use-elapsed-clock'
import { usePaneChat } from './use-pane-chat'

const STATUS_FILL = { running: 'half', failed: 'full', done: 'full' } as const

function SubagentStatusView({
  status,
  muted = false
}: {
  readonly status: SubagentStatus
  readonly muted?: boolean
}): React.JSX.Element {
  return (
    <Status>
      <StatusMedia fill={STATUS_FILL[status]} />
      <StatusName className={muted ? undefined : 'text-foreground'}>
        {SUBAGENT_STATUS_NAME[status]}
      </StatusName>
    </Status>
  )
}

function Section({
  title,
  children
}: {
  readonly title: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <section aria-label={title} className="flex flex-col gap-2 py-3">
      <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>
      {children}
    </section>
  )
}

function SubagentList({
  subagents,
  onShow
}: {
  readonly subagents: ReadonlyArray<Subagent>
  readonly onShow: (toolCallId: string) => void
}): React.JSX.Element {
  const captionId = useId()
  if (subagents.length === 0) {
    return <p className="text-muted-foreground text-sm">No subagents in this thread</p>
  }
  return (
    <div className="flex flex-col gap-2">
      <p id={captionId} className="text-muted-foreground text-xs">
        {subagents.length} {subagents.length === 1 ? 'subagent' : 'subagents'} in this thread
      </p>
      <List aria-labelledby={captionId} peekValue={null}>
        {subagents.map((subagent) => (
          <ListRow key={subagent.toolCallId} value={subagent.toolCallId}>
            <ListRowLink
              render={<button type="button" />}
              className="text-left"
              onClick={() => onShow(subagent.toolCallId)}
            >
              <ListRowSubject>
                <ListRowName title={subagent.description}>{subagent.description}</ListRowName>
              </ListRowSubject>
              <ListRowFact className="text-xs">
                <SubagentStatusView status={subagent.status} />
              </ListRowFact>
              <ListRowFact className="text-xs text-muted-foreground">
                <Figure value={subagent.toolCount} />
                <span className="ps-1">{toolNoun(subagent.toolCount)}</span>
              </ListRowFact>
              <ListRowFact className="text-xs text-muted-foreground tabular-nums">
                {subagent.elapsedMs === undefined ? '' : formatElapsed(subagent.elapsedMs)}
              </ListRowFact>
            </ListRowLink>
          </ListRow>
        ))}
      </List>
    </div>
  )
}

function SubagentDetail({
  subagent,
  onBack
}: {
  readonly subagent: Subagent
  readonly onBack: () => void
}): React.JSX.Element {
  const running = subagent.status === 'running'
  return (
    <div className="flex flex-col divide-y divide-border">
      <div className="flex flex-col gap-2 pb-3">
        <Button variant="ghost" size="xs" className="-ml-2 w-fit" onClick={onBack}>
          <ChevronLeft data-icon="inline-start" />
          All subagents
        </Button>
        <h2 className="text-balance font-medium text-sm">{subagent.description}</h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
          <SubagentStatusView status={subagent.status} muted />
          {subagent.subagentType !== undefined && (
            <span className="font-mono">{subagent.subagentType}</span>
          )}
          <span className="ms-auto tabular-nums">
            {subagent.toolCount} {toolNoun(subagent.toolCount)}
            {subagent.elapsedMs === undefined ? '' : `, ${formatElapsed(subagent.elapsedMs)}`}
          </span>
        </p>
      </div>
      {subagent.prompt !== undefined && (
        <Section title="Prompt">
          <p className="whitespace-pre-wrap text-muted-foreground text-sm">{subagent.prompt}</p>
        </Section>
      )}
      <Section title="Steps">
        {subagent.steps.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            {running ? 'No steps yet' : 'No steps recorded'}
          </p>
        ) : (
          <div className="flex min-w-0 flex-col gap-1">
            {subagent.steps.map((step, index) => {
              const stepKey = `${subagent.toolCallId}:${index}`
              return <PartView key={stepKey} part={step} />
            })}
          </div>
        )}
      </Section>
      {!running && subagent.result !== undefined && (
        <Section title={subagent.status === 'failed' ? 'Failed' : 'Result'}>
          <Markdown content={subagent.result} className="text-sm" />
        </Section>
      )}
    </div>
  )
}

/**
 * The Subagents panel body for pane `paneId`: the list of the thread's subagents, or the one
 * {@link useShownSubagent} names. A shown id that is no longer in the thread, as after a rewind,
 * shows the list. A relative image path in the subagent's Markdown resolves against the pane's
 * working directory.
 */
export function SubagentsPanel({ paneId }: { readonly paneId: PaneId }): React.JSX.Element {
  const state = usePaneChat(paneId)
  const { nowMs } = useElapsedClock(anySubagentRunning(state), '')
  const { shown, show, showList } = useShownSubagent(paneId)
  const subagents = subagentsIn(state, nowMs)
  const subagent = subagents.find((candidate) => candidate.toolCallId === shown)
  const workspace = useWorkspace()
  const found = workspace === undefined ? undefined : tabOf(workspace, paneId)
  const cwd = found !== undefined && Result.isSuccess(found) ? found.success.tab.config.cwd : ''
  if (subagent === undefined) return <SubagentList subagents={subagents} onShow={show} />
  return (
    <PaneIdContext value={paneId}>
      <PaneDirectoryContext value={cwd}>
        <SubagentDetail subagent={subagent} onBack={showList} />
      </PaneDirectoryContext>
    </PaneIdContext>
  )
}
