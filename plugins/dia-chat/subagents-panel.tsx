import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Figure,
  List,
  type ListInstance,
  ListRow,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  Status,
  StatusMedia,
  StatusName,
  StepStatusIcon,
  useListKeyboard,
  useListRow,
  useServiceAtom
} from '@dia/renderer-plugin'
import type { SubagentStep, ToolCallPart } from '@dia-plugin/dia-run-events/chat'
import { isSubagentCall } from '@dia-plugin/dia-run-events/chat'
import { WorkspaceUiKey } from '@dia-plugin/dia-workspace/ui'
import { type PaneId, tabOf } from '@dia-plugin/dia-workspace/workspace'
import { cva } from 'class-variance-authority'
import { Duration, Effect, Result } from 'effect'
import { Check, ChevronLeft, Copy } from 'lucide-react'
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { formatElapsed } from './elapsed'
import { useShownSubagent } from './hooks/use-shown-subagent'
import { Markdown } from './markdown'
import { PaneDirectoryContext } from './pane-directory'
import { PaneIdContext } from './pane-id'
import {
  anySubagentRunning,
  SUBAGENT_STATUS_NAME,
  type Subagent,
  type SubagentStatus,
  subagentElapsedMs,
  subagentsIn,
  toolNoun
} from './subagents'
import { PartView } from './transcript-parts'
import { useElapsedClock } from './use-elapsed-clock'
import { usePaneChat } from './use-pane-chat'

const STATUS_FILL = { running: 'half', failed: 'full', done: 'full' } as const
const SHOWN_STEPS = 8
const COPIED_MS = Duration.toMillis(Duration.seconds(2))

const sectionTitle = cva('font-medium text-xs', {
  variants: { failed: { true: 'text-destructive', false: 'text-muted-foreground' } }
})

const promptText = cva(
  'max-w-prose whitespace-pre-wrap font-mono text-muted-foreground text-xs [overflow-wrap:anywhere]',
  { variants: { expanded: { true: '', false: 'line-clamp-6' } } }
)

type PartOf = (toolCallId: string) => ToolCallPart | undefined

const NowContext = createContext<number | undefined>(undefined)

function SubagentNow({
  running,
  children
}: {
  readonly running: boolean
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { nowMs } = useElapsedClock(running, '')
  return <NowContext value={nowMs}>{children}</NowContext>
}

function SubagentElapsed({ part }: { readonly part: ToolCallPart | undefined }): React.ReactNode {
  const nowMs = use(NowContext)
  const elapsedMs = part === undefined ? undefined : subagentElapsedMs(part, nowMs)
  return elapsedMs === undefined ? null : formatElapsed(elapsedMs)
}

function SubagentStatusView({
  status,
  muted = false
}: {
  readonly status: SubagentStatus
  readonly muted?: boolean
}): React.JSX.Element {
  return (
    <Status className={status === 'failed' ? 'text-destructive' : undefined}>
      <StatusMedia fill={STATUS_FILL[status]} />
      <StatusName className={muted ? undefined : 'text-foreground'}>
        {SUBAGENT_STATUS_NAME[status]}
      </StatusName>
    </Status>
  )
}

function CopyButton({
  label,
  text
}: {
  readonly label: string
  readonly text: string
}): React.JSX.Element {
  const [copies, setCopies] = useState(0)
  useEffect(() => {
    if (copies === 0) return
    const timer = window.setTimeout(() => setCopies(0), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copies])
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopies((count) => count + 1)
        Effect.runSync(Effect.logDebug('Copied subagent text', { label }))
      },
      (cause: unknown) =>
        Effect.runSync(Effect.logWarning('Could not copy subagent text', { label, cause }))
    )
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} onClick={copy}>
      {copies > 0 ? <Check /> : <Copy />}
    </Button>
  )
}

function Section({
  title,
  failed = false,
  action,
  children
}: {
  readonly title: string
  readonly failed?: boolean
  readonly action?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2 py-3">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h4 className={sectionTitle({ failed })}>{title}</h4>
        {action}
      </div>
      {children}
    </section>
  )
}

function PromptText({ text }: { readonly text: string }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const paragraph = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const element = paragraph.current
    if (element === null || expanded) return
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded])
  return (
    <>
      <p ref={paragraph} className={promptText({ expanded })}>
        {text}
      </p>
      {(overflows || expanded) && (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit"
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? 'Show less' : 'Show full prompt'}
        </Button>
      )}
    </>
  )
}

function StepList({
  toolCallId,
  steps,
  running
}: {
  readonly toolCallId: string
  readonly steps: ReadonlyArray<SubagentStep>
  readonly running: boolean
}): React.JSX.Element {
  const [showAll, setShowAll] = useState(false)
  if (steps.length === 0) {
    return running ? (
      <p className="flex items-center gap-2 text-muted-foreground text-xs">
        <StepStatusIcon status="running" />
        Starting…
      </p>
    ) : (
      <p className="text-muted-foreground text-xs">No steps recorded</p>
    )
  }
  const hidden = showAll ? 0 : Math.max(0, steps.length - SHOWN_STEPS)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {hidden > 0 && (
        <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={() => setShowAll(true)}>
          Show {hidden} earlier {hidden === 1 ? 'step' : 'steps'}
        </Button>
      )}
      {steps.slice(hidden).map((step, index) => {
        const stepKey = `${toolCallId}:${hidden + index}`
        return <PartView key={stepKey} part={step} />
      })}
    </div>
  )
}

function SubagentRow({
  list,
  subagent,
  part,
  onShow
}: {
  readonly list: ListInstance
  readonly subagent: Subagent
  readonly part: ToolCallPart | undefined
  readonly onShow: (toolCallId: string) => void
}): React.JSX.Element {
  const row = useListRow(list, subagent.toolCallId)
  return (
    <ListRow {...row.rowProps}>
      <ListRowLink
        {...row.linkProps}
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
          <SubagentElapsed part={part} />
        </ListRowFact>
      </ListRowLink>
    </ListRow>
  )
}

function SubagentList({
  subagents,
  partOf,
  focusRow,
  onRowFocused,
  onShow
}: {
  readonly subagents: ReadonlyArray<Subagent>
  readonly partOf: PartOf
  readonly focusRow: string | undefined
  readonly onRowFocused: () => void
  readonly onShow: (toolCallId: string) => void
}): React.JSX.Element {
  const captionId = useId()
  const list = useListKeyboard()
  useLayoutEffect(() => {
    if (focusRow === undefined) return
    list.rovingFocus.focus(focusRow)
    onRowFocused()
  }, [list, focusRow, onRowFocused])
  if (subagents.length === 0) {
    return (
      <div className="p-3">
        <Empty role="status" className="gap-3 px-2 py-8">
          <EmptyHeader>
            <EmptyTitle>No subagents in this thread</EmptyTitle>
            <EmptyDescription>
              Subagents appear here when the agent uses the Agent tool.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 p-3">
      <p id={captionId} className="text-muted-foreground text-xs">
        {subagents.length} {subagents.length === 1 ? 'subagent' : 'subagents'} in this thread
      </p>
      <List {...list.getListProps()} aria-labelledby={captionId}>
        {subagents.map((subagent) => (
          <SubagentRow
            key={subagent.toolCallId}
            list={list}
            subagent={subagent}
            part={partOf(subagent.toolCallId)}
            onShow={onShow}
          />
        ))}
      </List>
    </div>
  )
}

function SubagentDetail({
  subagent,
  part,
  focusTitle,
  onTitleFocused,
  onBack
}: {
  readonly subagent: Subagent
  readonly part: ToolCallPart | undefined
  readonly focusTitle: boolean
  readonly onTitleFocused: () => void
  readonly onBack: () => void
}): React.JSX.Element {
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (!focusTitle) return
    title.current?.focus()
    onTitleFocused()
  }, [focusTitle, onTitleFocused])
  const running = subagent.status === 'running'
  const prompt = subagent.prompt !== undefined && (
    <Section
      key="prompt"
      title="Prompt"
      action={<CopyButton label="Copy prompt" text={subagent.prompt} />}
    >
      <PromptText text={subagent.prompt} />
    </Section>
  )
  const steps = (
    <Section key="steps" title="Steps">
      <StepList toolCallId={subagent.toolCallId} steps={subagent.steps} running={running} />
    </Section>
  )
  const failed = subagent.status === 'failed'
  const result = !running && subagent.result !== undefined && (
    <Section
      key="result"
      title={failed ? 'Failed' : 'Result'}
      failed={failed}
      action={<CopyButton label="Copy result" text={subagent.result} />}
    >
      <Markdown content={subagent.result} className="text-sm" />
    </Section>
  )
  return (
    <div className="flex min-w-0 flex-col divide-y divide-border p-3">
      <div className="flex flex-col gap-2 pb-3">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={onBack}>
          <ChevronLeft data-icon="inline-start" />
          All subagents
        </Button>
        <h3 ref={title} tabIndex={-1} className="text-balance font-medium text-sm outline-none">
          {subagent.description}
        </h3>
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
          <SubagentStatusView status={subagent.status} muted />
          {subagent.subagentType !== undefined && (
            <span className="font-mono">{subagent.subagentType}</span>
          )}
          <span className="ms-auto">
            <Figure value={subagent.toolCount} />
            <span className="ps-1">{toolNoun(subagent.toolCount)}</span>
          </span>
          <span className="tabular-nums">
            <SubagentElapsed part={part} />
          </span>
        </p>
      </div>
      {running ? [steps, prompt] : [result, prompt, steps]}
    </div>
  )
}

const subagentCallsIn = (
  messages: ReturnType<typeof usePaneChat>['messages']
): ReadonlyMap<string, ToolCallPart> =>
  new Map(
    messages.flatMap((message) =>
      message.parts.filter(isSubagentCall).map((part) => [part.toolCallId, part] as const)
    )
  )

/**
 * The Subagents panel body for pane `paneId`: the list of the thread's subagents, or the one
 * {@link useShownSubagent} names. A shown id that is no longer in the thread, as after a rewind,
 * shows the list. A relative image path in the subagent's Markdown resolves against the pane's
 * working directory.
 */
export function SubagentsPanel({ paneId }: { readonly paneId: PaneId }): React.JSX.Element {
  const state = usePaneChat(paneId)
  const { shown, show, showList } = useShownSubagent(paneId)
  const [openedFromList, setOpenedFromList] = useState<string | undefined>(undefined)
  const [focusRow, setFocusRow] = useState<string | undefined>(undefined)
  const subagents = subagentsIn(state, undefined)
  const calls = subagentCallsIn(state.messages)
  const partOf: PartOf = (toolCallId) => calls.get(toolCallId)
  const subagent = subagents.find((candidate) => candidate.toolCallId === shown)
  const workspace = useServiceAtom(WorkspaceUiKey, (ui) => ui.workspace, undefined)
  const found = workspace === undefined ? undefined : tabOf(workspace, paneId)
  const cwd = found !== undefined && Result.isSuccess(found) ? found.success.tab.config.cwd : ''
  const showFromList = (toolCallId: string) => {
    setOpenedFromList(toolCallId)
    show(toolCallId)
  }
  const clearFocusRow = useCallback(() => setFocusRow(undefined), [])
  const clearOpenedFromList = useCallback(() => setOpenedFromList(undefined), [])
  const backToList = (toolCallId: string) => {
    setFocusRow(toolCallId)
    setOpenedFromList(undefined)
    showList()
  }
  return (
    <SubagentNow running={anySubagentRunning(state)}>
      {subagent === undefined ? (
        <SubagentList
          subagents={subagents}
          partOf={partOf}
          focusRow={focusRow}
          onRowFocused={clearFocusRow}
          onShow={showFromList}
        />
      ) : (
        <PaneIdContext value={paneId}>
          <PaneDirectoryContext value={cwd}>
            <SubagentDetail
              key={subagent.toolCallId}
              subagent={subagent}
              part={partOf(subagent.toolCallId)}
              focusTitle={openedFromList === subagent.toolCallId}
              onTitleFocused={clearOpenedFromList}
              onBack={() => backToList(subagent.toolCallId)}
            />
          </PaneDirectoryContext>
        </PaneIdContext>
      )}
    </SubagentNow>
  )
}
