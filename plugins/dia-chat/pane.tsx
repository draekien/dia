import {
  Bubble,
  BubbleContent,
  Button,
  cn,
  formatResetTime,
  ImageAttribution,
  ImageGallery,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
  Marker,
  MarkerContent,
  MarkerIcon,
  Message,
  MessageContent,
  PluginBoundary,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useList,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import {
  disabledPermissionModesFor,
  findModelOption,
  fitThinkingLevel,
  thinkingLevelsFor
} from '@dia-plugin/dia-agent-adapters/models'
import type {
  PermissionResponse,
  QuestionResponse,
  SendMode,
  UserInputRequest
} from '@dia-plugin/dia-agent-adapters/session'
import {
  DEFAULT_PERMISSION_MODE,
  DEFAULT_THINKING_LEVEL,
  type PermissionMode,
  type ThinkingLevel
} from '@dia-plugin/dia-agent-adapters/session'
import { AgentAdaptersUiKey, NO_PERMISSION_MODES } from '@dia-plugin/dia-agent-adapters/ui'
import {
  BottomPanelsSlot,
  PanelsSlot,
  RailActionsSlot,
  RailRowsSlot,
  type TurnFooter,
  TurnFootersSlot
} from '@dia-plugin/dia-chat/slots'
import {
  isParkNotice,
  lastConversationMessage,
  lastUserText,
  type MessagePart,
  type PaneMessage
} from '@dia-plugin/dia-run-events/chat'
import { awaitsUser, type RunSummary } from '@dia-plugin/dia-run-events/summaries'
import { NO_SUMMARIES, RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import { WorkspaceUiKey, workspaceActionsOrAbsent } from '@dia-plugin/dia-workspace/ui'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { useForm, useStore } from '@tanstack/react-form'
import { cva } from 'class-variance-authority'
import { AsyncResult } from 'effect/reactivity'
import { AlertTriangle, ArrowUp, ListPlus, Plus, RotateCcw, SquareIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { resolvePermission, resolvePlanReview, resolveQuestion } from './answer-requests'
import { AttachmentChip, SentAttachments } from './attachment-chips'
import { BottomPanel } from './bottom-panel'
import { ClarifyingQuestionCard, type ClarifyingQuestionHandle } from './clarifying-question-card'
import {
  type ComposerAction,
  composerAction,
  composerActionHint,
  composerPlaceholder,
  NEW_WORK_PLACEHOLDER
} from './composer-action'
import { useComposerCompletion } from './composer-completion'
import { PermissionModeSelect, ThinkingLevelSelect } from './composer-setting-selects'
import { ComposerStatusEntries } from './composer-status'
import { CONTEXT_ROW_ID } from './context-card'
import { contextNeedsAttention } from './context-meter'
import { ContextWarning } from './context-warning'
import { formatElapsed } from './elapsed'
import { useAttachmentTypes } from './hooks/use-attachment-types'
import { useRightPanelShows } from './hooks/use-right-panel'
import { useRailLayout } from './hooks/use-session-rail'
import { SUBAGENTS_PANEL, useShownSubagent } from './hooks/use-shown-subagent'
import { useToolCallViews } from './hooks/use-tool-call-views'
import { InstallNotice } from './install-notice'
import { Markdown } from './markdown'
import { ModelPicker } from './model-picker'
import {
  paneChatAtom,
  paneEditQueuedAtom,
  paneInterruptAtom,
  paneRemoveQueuedAtom,
  paneRewindAtom,
  paneSendAtom,
  paneSendQueuedNowAtom
} from './pane-chat-atoms'
import { PaneDirectoryContext } from './pane-directory'
import { PaneIdContext } from './pane-id'
import { rewindRowState, rewindTargets } from './pane-rewind'
import { PermissionRequestCard } from './permission-request-card'
import { PlanReviewCard } from './plan-review-card'
import { PluginItemView } from './plugin-item-view'
import { sendModeAtom, sendModeForEnter, transcriptWidthAtom } from './preferences'
import { QueuedMessages } from './queued-messages'
import { RewindAction, type RewindActionProps } from './rewind-action'
import { RightPanel } from './right-panel'
import { SessionRail } from './session-rail'
import { railRowKey } from './session-rail-state'
import { type LiveSteps, StepsSection } from './steps-section'
import { anySubagentRunning } from './subagents'
import { showsSetup, TabSetupSteps } from './tab-setup-steps'
import { ThreadHeading } from './thread-heading'
import { approximateTokens, exactTokens } from './token-count'
import { ToolCallLabel } from './tool-call-label'
import { PartView, type SubagentCardsProps } from './transcript-parts'
import { TranscriptItem, TranscriptScroller } from './transcript-scroller'
import { turnActivity } from './turn-activity'
import { StallActions, TurnActivityLine } from './turn-activity-line'
import { turnEnds } from './turn-ends'
import { turnProgressSignature } from './turn-progress'
import { liveSection, type StepsSection as StepsSectionBlock, turnBlocks } from './turn-steps'
import { filesOf, useComposerAttachments } from './use-composer-attachments'
import { useElapsedClock } from './use-elapsed-clock'
import { usePaneChat } from './use-pane-chat'

interface PaneProps {
  paneId: string
  cwd: string
  model: string
  backend: string
  thinkingLevel?: ThinkingLevel
  permissionMode?: PermissionMode
  focusComposer?: boolean
  projectName?: string
  /** The session's owner sets its model, thinking level and permission mode; hides their pickers and rewind. */
  fixedSettings?: boolean
}

const CONTEXT_ROW_KEY = `dia-chat.${CONTEXT_ROW_ID}`

function NoticeLinkButton({ link }: { readonly link: NonNullable<PaneMessage['link']> }) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  return (
    <Button
      variant="inline"
      className="px-1"
      onClick={() => actions.openPage({ plugin: link.plugin, id: link.page, target: link.target })}
    >
      {link.label}
    </Button>
  )
}

/** The classes of the centred transcript column, capped at the app-wide transcript `width`. */
export const transcriptColumn = cva('mx-auto w-full', {
  variants: {
    width: {
      narrow: 'max-w-2xl',
      default: 'max-w-3xl',
      wide: 'max-w-5xl'
    }
  }
})

const COLUMN_MAX_PX = { narrow: 672, default: 768, wide: 1024 } as const

function UserPartView({ part }: { part: MessagePart }): React.ReactNode {
  if (part.type !== 'text' || part.content.trim() === '') return null
  return (
    <Bubble variant="tinted" align="end">
      <BubbleContent>
        <Markdown content={part.content} />
      </BubbleContent>
    </Bubble>
  )
}

const sectionLive = (
  section: StepsSectionBlock,
  live: LiveSteps,
  nowMs: number | undefined
): LiveSteps => {
  const firstAt = section.parts[0]?.startedAt
  return {
    ...live,
    label: live.label ?? latestStepLabel(section),
    activity:
      firstAt === undefined || nowMs === undefined || live.activity.elapsedLabel === undefined
        ? live.activity
        : {
            ...live.activity,
            elapsedLabel: formatElapsed(Math.max(0, (section.followedAt ?? nowMs) - firstAt))
          }
  }
}

const isLiveTurn = (message: PaneMessage): boolean =>
  message.role === 'assistant' && message.parts.some((part) => part.startedAt !== undefined)

function TurnBlocksView({
  message,
  live,
  nowMs,
  subagents
}: {
  message: PaneMessage
  live: LiveSteps | undefined
  nowMs: number | undefined
  subagents: SubagentCardsProps | undefined
}): React.JSX.Element {
  const views = useToolCallViews()
  const blocks = turnBlocks(message.parts, views.standsAlone)
  const shownLive = liveSection(blocks)
  return (
    <>
      {blocks.map((block, blockIndex) => {
        const key = `${message.id}:${blockIndex}`
        if (block.type !== 'steps') return <PartView key={key} part={block} subagents={subagents} />
        return (
          <StepsSection
            key={key}
            section={block}
            live={
              block === shownLive && live !== undefined
                ? sectionLive(block, live, nowMs)
                : undefined
            }
          >
            {block.parts.map((part, partIndex) => {
              const partKey = `${key}:${partIndex}`
              return <PartView key={partKey} part={part} />
            })}
          </StepsSection>
        )
      })}
    </>
  )
}

function latestStepLabel(section: StepsSectionBlock): React.ReactNode {
  const latest = section.parts.at(-1)
  if (latest?.type !== 'tool-call') return 'Thinking'
  return (
    <span className="flex min-w-0 items-center gap-2 font-mono">
      <ToolCallLabel part={latest} />
    </span>
  )
}

function TokenCount({ count }: { count: number }): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="cursor-default">
            <span aria-hidden="true">{approximateTokens(count)}</span>
            <span className="sr-only">{exactTokens(count)}</span>
          </span>
        }
      />
      <TooltipContent>{exactTokens(count)}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Renders one {@link PaneMessage} as an aligned bubble stack: user turns as a
 * single trailing tinted bubble, assistant turns as their ordered parts
 * (collapsed thinking disclosures, Markdown text with no bubble, tool-call status rows).
 * Thinking parts render as a collapsed `Thinking` disclosure, click to expand.
 * Text parts render markdown directly with no reveal animation. Pass `rewind` for an agent turn
 * the user may rewind to (one `rewindTargets` maps): a {@link RewindAction} row under the turn
 * shows `rewind.state` and calls `rewind.onStart` after a press and hold, keeping this turn and
 * discarding everything after it.
 * An assistant turn that streamed in this session collapses each run of steps into a section
 * and keeps its text visible between them (see {@link turnBlocks}); a turn restored from history
 * shows every part. Pass `live` for the turn still running, to show
 * its activity on its last section's summary line; `nowMs` (epoch milliseconds) times
 * that section from its first part.
 * Pass a message from a pane's chat state ({@link paneChatAtom}). A user turn's attachments show
 * as read-only chips under its text, with paths relative to `cwd`; a relative image path in the
 * turn's Markdown resolves against `cwd`.
 * A call that started a subagent shows as a card outside any section; pass `subagents` to time
 * running cards and to make them open the Subagents panel.
 * A plugin item draws with its `TranscriptItemViewsSlot` view for pane `paneId`, and draws nothing
 * without `paneId` or a matching view.
 */
export function MessageView({
  message,
  rewind,
  live,
  nowMs,
  subagents,
  cwd = '',
  paneId
}: {
  message: PaneMessage
  rewind?: RewindActionProps
  live?: LiveSteps
  nowMs?: number
  subagents?: SubagentCardsProps
  cwd?: string
  paneId?: string
}): React.ReactNode {
  if (message.role === 'plugin') {
    return paneId === undefined ||
      message.plugin === undefined ||
      message.kind === undefined ? null : (
      <PluginItemView
        paneId={paneId}
        itemId={message.id}
        plugin={message.plugin}
        kind={message.kind}
      />
    )
  }
  if (message.role === 'user' && message.resumedAt !== undefined) {
    return (
      <Marker variant="separator" className="py-1 text-xs">
        <MarkerContent>
          Resumed at {formatResetTime(message.resumedAt, nowMs ?? message.resumedAt)}
        </MarkerContent>
      </Marker>
    )
  }
  if (message.role === 'notice') {
    const text = message.parts.find((part) => part.type === 'text')?.content ?? ''
    const compaction = message.compaction
    const link = message.link
    return (
      <Marker variant="separator" className="py-1 text-xs">
        <MarkerContent>
          {text}
          {link !== undefined && <NoticeLinkButton link={link} />}
          {compaction?.postTokens !== undefined && (
            <>
              {' — '}
              <TokenCount count={compaction.preTokens} />
              {' → '}
              <TokenCount count={compaction.postTokens} />
              <span aria-hidden="true"> tokens</span>
            </>
          )}
        </MarkerContent>
      </Marker>
    )
  }
  if (message.role === 'error') {
    const text = message.parts.find((part) => part.type === 'text')?.content ?? ''
    return (
      <Marker className="py-1 text-destructive text-xs">
        <MarkerIcon>
          <AlertTriangle className="size-3" />
        </MarkerIcon>
        <MarkerContent>{text}</MarkerContent>
      </Marker>
    )
  }
  const isUser = message.role === 'user'
  return (
    <ImageAttribution label={isUser ? 'You' : 'Agent'}>
      <PaneDirectoryContext value={cwd}>
        <div className={rewind !== undefined ? 'group/turn' : undefined}>
          <Message align={isUser ? 'end' : 'start'}>
            <MessageContent>
              {isLiveTurn(message) ? (
                <TurnBlocksView message={message} live={live} nowMs={nowMs} subagents={subagents} />
              ) : (
                message.parts.map((part, index) => {
                  const key = `${message.id}:${index}`
                  return isUser ? (
                    <UserPartView key={key} part={part} />
                  ) : (
                    <PartView key={key} part={part} subagents={subagents} />
                  )
                })
              )}
              {isUser && message.attachments !== undefined && (
                <SentAttachments attachments={message.attachments} cwd={cwd} />
              )}
            </MessageContent>
          </Message>
          {rewind !== undefined && <RewindAction {...rewind} />}
        </div>
      </PaneDirectoryContext>
    </ImageAttribution>
  )
}

const MODIFIER_KEY =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
    ? '⌘'
    : 'Ctrl'

const actionIcons = { queue: ListPlus, sendNow: ArrowUp, stop: SquareIcon } as const

/**
 * The composer's bottom-right icon button for `action`, with `hint` as its tooltip. Clicking a
 * `stop` action calls `onStop`; clicking a `submit` action calls `onSubmit` with the click, whose
 * Cmd/Ctrl state picks the send mode. Its label is announced politely when it changes.
 */
export function ComposerActionButton({
  action,
  hint,
  onStop,
  onSubmit
}: {
  action: ComposerAction
  hint: readonly [string, string]
  onStop: () => void
  onSubmit: (event: React.MouseEvent) => void
}): React.JSX.Element {
  const Icon = actionIcons[action.icon]
  const isStop = action.kind === 'stop'
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <InputGroupButton
              type="button"
              {...(isStop
                ? { variant: 'outline' as const }
                : {
                    variant: 'filled' as const,
                    color: action.disabled ? ('secondary' as const) : ('primary' as const)
                  })}
              size="icon"
              className="ml-auto transition-colors duration-150 motion-reduce:transition-none"
              aria-label={action.label}
              disabled={!isStop && action.disabled}
              onClick={isStop ? onStop : onSubmit}
            >
              <Icon
                key={action.icon}
                className="animate-in duration-150 fade-in motion-reduce:animate-none"
              />
            </InputGroupButton>
          }
        />
        <TooltipContent side="top" align="end">
          {isStop ? (
            action.label
          ) : (
            <div className="flex flex-col gap-0.5">
              <span>{hint[0]}</span>
              <span className="opacity-70">{hint[1]}</span>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
      <span className="sr-only" aria-live="polite">
        {action.label}
      </span>
    </>
  )
}

const unansweredRequest = (
  summary: RunSummary | undefined,
  answeredRequestId: string | null
): UserInputRequest | undefined => {
  if (summary?.status._tag !== 'StatusNeedsInput') return undefined
  const { request } = summary.status
  return request?.requestId === answeredRequestId ? undefined : request
}

function TurnFooters({
  footers,
  paneId,
  messageIds
}: {
  readonly footers: ReturnType<typeof useList<TurnFooter>>
  readonly paneId: string
  readonly messageIds: ReadonlyArray<string>
}): React.ReactNode {
  return footers.map((footer) => {
    const Footer = footer.component
    return (
      <PluginBoundary
        key={`${footer.key.plugin}.${footer.key.id}`}
        plugin={footer.key.plugin}
        at={TurnFootersSlot.name}
        resetKey={Footer}
        fallback={() => null}
      >
        <Footer paneId={paneId} messageIds={messageIds} />
      </PluginBoundary>
    )
  })
}

function ChatSessionRail({ paneId }: { readonly paneId: string }) {
  return (
    <SessionRail paneId={paneId} rows={useList(RailRowsSlot)} actions={useList(RailActionsSlot)} />
  )
}

function ChatRightPanel({ paneId }: { readonly paneId: string }) {
  return <RightPanel paneId={paneId} panels={useList(PanelsSlot)} />
}

function ChatBottomPanel({ paneId }: { readonly paneId: string }) {
  return <BottomPanel paneId={paneId} panels={useList(BottomPanelsSlot)} />
}

function PaneChat({
  paneId,
  cwd,
  model,
  backend,
  onModelChange,
  thinkingLevel,
  thinkingLevels,
  onThinkingLevelChange,
  permissionMode,
  disabledPermissionModes,
  onPermissionModeChange,
  column,
  columnMax,
  focusComposer,
  projectName,
  fixedSettings
}: {
  paneId: string
  cwd: string
  model: string
  backend: string
  onModelChange: (model: string) => void
  thinkingLevel: ThinkingLevel
  thinkingLevels: ReadonlyArray<ThinkingLevel>
  onThinkingLevelChange: (level: ThinkingLevel) => void
  permissionMode: PermissionMode
  disabledPermissionModes: ReadonlyArray<PermissionMode>
  column: string
  columnMax: number
  onPermissionModeChange: (mode: PermissionMode) => void
  focusComposer: boolean
  projectName: string | undefined
  fixedSettings: boolean
}): React.JSX.Element {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const chat = usePaneChat(paneId)
  const attention = chat.attention
  const sendMessage = useAtomSet(paneSendAtom(paneId))
  const editQueued = useAtomSet(paneEditQueuedAtom(paneId))
  const removeQueued = useAtomSet(paneRemoveQueuedAtom(paneId))
  const sendQueuedNow = useAtomSet(paneSendQueuedNowAtom(paneId))
  const stop = useAtomSet(paneInterruptAtom(paneId))
  const defaultSendMode = useAtomValue(sendModeAtom)
  const [rewindProgress, commandRewind] = useAtom(paneRewindAtom(paneId))
  const targets = useMemo(() => rewindTargets(chat.messages), [chat.messages])
  const endedTurns = useMemo(() => turnEnds(chat.messages), [chat.messages])
  const turnFooters = useList(TurnFootersSlot)
  const rewindRowFor = (message: PaneMessage): RewindActionProps | undefined => {
    const target = targets.get(message.id)
    if (target === undefined || fixedSettings) return undefined
    return {
      state: rewindRowState(rewindProgress, target),
      onStart: () => commandRewind({ type: 'start', target }),
      onDismiss: () => commandRewind({ type: 'dismiss' })
    }
  }

  const adapterStatus = useServiceAtom(AgentAdaptersUiKey, (ui) => ui.status(backend), undefined)
  const [modifierHeld, setModifierHeld] = useState(false)
  const [dragging, setDragging] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const questionRef = useRef<ClarifyingQuestionHandle>(null)
  const attachments = useComposerAttachments(useAttachmentTypes(backend))

  // biome-ignore lint/correctness/useExhaustiveDependencies: focuses once, when the composer first mounts
  useEffect(() => {
    if (focusComposer) textareaRef.current?.focus()
  }, [])

  const summary = useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES).get(paneId)
  const [answeredRequestId, setAnsweredRequestId] = useState<string | null>(null)
  const pendingRequest = unansweredRequest(summary, answeredRequestId)
  const pendingPermission = pendingRequest?._tag === 'PermissionRequest' ? pendingRequest : null
  const pendingQuestion = pendingRequest?._tag === 'ClarifyingQuestion' ? pendingRequest : null
  const pendingPlanReview = pendingRequest?._tag === 'PlanReview' ? pendingRequest : null

  const isLoading = chat.isLoading
  const [paneWidth, setPaneWidth] = useState<number>()
  const rail = useRailLayout(paneWidth, columnMax)
  const historyLoaded = AsyncResult.isSuccess(useAtomValue(paneChatAtom(paneId)))
  const lastMessage = lastConversationMessage(chat.messages)
  const emptySession = chat.messages.length === 0 && !isLoading && chat.queued.length === 0
  const contextRow = useList(RailRowsSlot).find((row) => railRowKey(row) === CONTEXT_ROW_KEY)
  const compactFailed = chat.compactionFailure?.reason === 'failed'
  const contextUsage = summary?.contextUsage
  const contextWarning =
    contextUsage !== undefined && contextNeedsAttention(contextUsage, compactFailed)
      ? contextUsage
      : null
  const activitySignature = useMemo(() => turnProgressSignature(chat), [chat])

  const { elapsedMs, idleMs, nowMs } = useElapsedClock(
    isLoading,
    activitySignature,
    chat.turnStartedAt
  )
  const parkedForUser = summary !== undefined && awaitsUser(summary)
  const activity = turnActivity(chat, elapsedMs, idleMs)

  const pendingInteraction = pendingRequest !== undefined
  const answeringQuestion = pendingQuestion !== null && attachments.ready.length === 0
  const retryText = lastUserText(chat)

  const resend = (): void => {
    if (retryText !== undefined) sendMessage({ text: retryText, mode: defaultSendMode })
  }
  const interruptAndRetry = (): void => {
    if (retryText !== undefined) sendMessage({ text: retryText, mode: 'steer' })
  }
  const showActivity = activity !== null && !pendingInteraction
  const liveSteps: LiveSteps | undefined = showActivity
    ? {
        activity,
        label: chat.turnStatus ?? undefined,
        onResend: resend,
        onInterruptAndRetry: interruptAndRetry
      }
    : undefined
  const toolCallViews = useToolCallViews()
  const activityInSteps =
    lastMessage !== undefined &&
    isLiveTurn(lastMessage) &&
    liveSection(turnBlocks(lastMessage.parts, toolCallViews.standsAlone)) !== undefined
  const { shown: shownSubagent, show: showSubagent } = useShownSubagent(paneId)
  const subagentPanelShows = useRightPanelShows(paneId, SUBAGENTS_PANEL)
  const subagentRunning = useMemo(() => anySubagentRunning(chat), [chat])
  const subagentClock = useElapsedClock(subagentRunning, '')
  const subagents: SubagentCardsProps = {
    nowMs: subagentClock.nowMs,
    shown: subagentPanelShows ? shownSubagent : undefined,
    onOpen: showSubagent
  }

  const clearPendingInteractions = (): void => {
    if (pendingRequest !== undefined) setAnsweredRequestId(pendingRequest.requestId)
  }

  const actionDefaultMode: SendMode = pendingInteraction ? 'steer' : defaultSendMode
  const trackModifier = (event: React.KeyboardEvent): void =>
    setModifierHeld(event.metaKey || event.ctrlKey)

  const stopTurn = (): void => {
    stop()
    clearPendingInteractions()
  }

  const form = useForm({
    defaultValues: { text: '' },
    onSubmitMeta: { mode: defaultSendMode } as { readonly mode: SendMode },
    onSubmit: ({ value, formApi, meta }) => {
      const text = value.text.trim()
      const ready = attachments.ready
      if (attachments.reading || (!text && ready.length === 0)) return
      if (answeringQuestion) {
        questionRef.current?.answerCurrent(text)
        formApi.reset()
        return
      }
      const mode = pendingInteraction ? 'steer' : meta.mode
      sendMessage({ text, mode, attachments: ready })
      if (mode === 'steer' || !isLoading) clearPendingInteractions()
      formApi.reset()
      attachments.clear()
    }
  })
  const completion = useComposerCompletion({
    text: useStore(form.store, (state) => state.values.text),
    setText: (value) => form.setFieldValue('text', value),
    textareaRef,
    commands: chat.slashCommands,
    cwd,
    listId: paneId,
    onPath: attachments.attach
  })

  function respondToPermission(response: PermissionResponse): void {
    if (!pendingPermission) return
    resolvePermission(paneId, pendingPermission.requestId, response)
    setAnsweredRequestId(pendingPermission.requestId)
  }

  function respondToQuestion(response: QuestionResponse): void {
    if (!pendingQuestion) return
    resolveQuestion(paneId, pendingQuestion.requestId, response)
    setAnsweredRequestId(pendingQuestion.requestId)
  }

  function respondToPlanReview(approved: boolean): void {
    if (!pendingPlanReview) return
    resolvePlanReview(paneId, pendingPlanReview.requestId, approved)
    setAnsweredRequestId(pendingPlanReview.requestId)
  }

  return (
    <TranscriptScroller
      contentClassName={column}
      shiftLeft={emptySession ? 0 : rail.shiftLeft}
      centred={historyLoaded ? emptySession : null}
      onWidthChange={setPaneWidth}
      aside={emptySession ? null : <ChatSessionRail paneId={paneId} />}
      lead={
        projectName === undefined ? null : (
          <div className="mb-6">
            <ThreadHeading>What are we building today in {projectName}?</ThreadHeading>
          </div>
        )
      }
      overlay={
        <>
          {pendingPermission !== null && (
            <PermissionRequestCard request={pendingPermission} onResolve={respondToPermission} />
          )}
          {pendingQuestion !== null && (
            <ClarifyingQuestionCard
              ref={questionRef}
              request={pendingQuestion}
              onResolve={respondToQuestion}
            />
          )}
          {pendingPlanReview !== null && (
            <PaneDirectoryContext value={cwd}>
              <PlanReviewCard request={pendingPlanReview} onResolve={respondToPlanReview} />
            </PaneDirectoryContext>
          )}
          <InstallNotice status={adapterStatus} />
          <form
            className="mt-2"
            onKeyDown={trackModifier}
            onKeyUp={trackModifier}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setModifierHeld(false)
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
              setDragging(true)
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDragging(false)
              }
            }}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              void attachments.add(filesOf(event.dataTransfer))
            }}
            onSubmit={(event) => {
              event.preventDefault()
              void form.handleSubmit({ mode: defaultSendMode })
            }}
          >
            <form.Field name="text">
              {(field) => {
                return (
                  <div className="relative">
                    {chat.warmingCommands && (
                      <div className="mb-1.5 flex items-center gap-2 px-1 text-muted-foreground text-xs">
                        <Spinner className="size-3.5" />
                        Loading commands…
                      </div>
                    )}
                    <QueuedMessages
                      queued={chat.queued}
                      held={chat.queueHeld}
                      paused={chat.queuePaused}
                      cwd={cwd}
                      onSendNow={(messageId) => {
                        sendQueuedNow(messageId)
                        clearPendingInteractions()
                      }}
                      onEdit={(messageId, text, kept) =>
                        editQueued({ messageId, text, attachments: kept })
                      }
                      onRemove={removeQueued}
                    />
                    {completion.menu}
                    <InputGroup
                      className={cn(
                        'transition-[color,box-shadow,border-color] duration-150 motion-reduce:transition-none',
                        dragging && 'outline-1 outline-primary outline-solid'
                      )}
                    >
                      {dragging && (
                        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-md bg-background/85 text-foreground text-sm">
                          Drop to attach
                        </div>
                      )}
                      <InputGroupTextarea
                        ref={textareaRef}
                        className="min-h-11 max-h-60"
                        value={field.state.value}
                        {...completion.textareaProps}
                        onPaste={(event) => {
                          const files = filesOf(event.clipboardData)
                          if (files.length === 0) return
                          event.preventDefault()
                          void attachments.add(files)
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.key === 'Backspace' &&
                            event.currentTarget.selectionStart === 0 &&
                            event.currentTarget.selectionEnd === 0 &&
                            attachments.drafts.length > 0
                          ) {
                            event.preventDefault()
                            attachments.removeLast()
                            return
                          }
                          if (completion.onKeyDown(event)) return
                          if (
                            event.key === 'Enter' &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault()
                            void form.handleSubmit({
                              mode: sendModeForEnter(defaultSendMode, event)
                            })
                          }
                        }}
                        placeholder={
                          emptySession
                            ? NEW_WORK_PLACEHOLDER
                            : composerPlaceholder(isLoading, actionDefaultMode, answeringQuestion)
                        }
                        aria-label="Message dia"
                      />
                      {attachments.drafts.length > 0 && (
                        <InputGroupAddon
                          align="block-start"
                          className="flex-wrap gap-1.5 pt-1 pb-0"
                        >
                          {attachments.drafts.map((draft) => (
                            <AttachmentChip
                              key={draft.key}
                              draft={draft}
                              cwd={cwd}
                              onRemove={() => attachments.remove(draft.key)}
                            />
                          ))}
                        </InputGroupAddon>
                      )}
                      <InputGroupAddon align="block-end">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <InputGroupButton
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                className="-ml-1.5 translate-y-2.5"
                                aria-label="Attach files"
                                onClick={() => fileInputRef.current?.click()}
                              >
                                <Plus />
                              </InputGroupButton>
                            }
                          />
                          <TooltipContent>Attach files, or drop, paste or type @</TooltipContent>
                        </Tooltip>
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          hidden
                          tabIndex={-1}
                          onChange={(event) => {
                            const files = [...(event.currentTarget.files ?? [])]
                            event.currentTarget.value = ''
                            void attachments.add(
                              files.map((file) => ({ file, isDirectory: false }))
                            )
                          }}
                        />
                        <ComposerActionButton
                          action={composerAction({
                            running: isLoading,
                            hasText:
                              field.state.value.trim() !== '' || attachments.ready.length > 0,
                            modifierHeld: modifierHeld && !pendingInteraction,
                            defaultMode: actionDefaultMode,
                            answering: answeringQuestion
                          })}
                          hint={composerActionHint({
                            running: isLoading,
                            pending: pendingInteraction,
                            answering: answeringQuestion,
                            defaultMode: actionDefaultMode,
                            modifierKey: MODIFIER_KEY
                          })}
                          onStop={stopTurn}
                          onSubmit={(event) =>
                            void form.handleSubmit({
                              mode: sendModeForEnter(defaultSendMode, event)
                            })
                          }
                        />
                      </InputGroupAddon>
                    </InputGroup>
                    <div className="mt-1 flex min-w-0 items-center gap-0.5 pl-[5px]">
                      {!fixedSettings && (
                        <>
                          <ModelPicker
                            only={backend}
                            value={{ backend, model }}
                            onChange={(selection) => onModelChange(selection.model)}
                          />
                          <ThinkingLevelSelect
                            value={thinkingLevel}
                            levels={thinkingLevels}
                            onChange={onThinkingLevelChange}
                          />
                          <PermissionModeSelect
                            value={permissionMode}
                            disabledModes={disabledPermissionModes}
                            onChange={onPermissionModeChange}
                          />
                        </>
                      )}
                      <div className="ml-auto flex min-w-0 items-center gap-2 pl-2">
                        {contextWarning !== null && contextRow !== undefined && (
                          <ContextWarning
                            row={contextRow}
                            usage={contextWarning}
                            compactFailed={compactFailed}
                          />
                        )}
                        <ComposerStatusEntries paneId={paneId} />
                      </div>
                    </div>
                  </div>
                )
              }}
            </form.Field>
          </form>
        </>
      }
    >
      <ImageGallery label="Images in this thread">
        {chat.messages.map((message) => (
          <TranscriptItem key={message.id} anchor={message.role === 'user'}>
            <MessageView
              message={message}
              cwd={cwd}
              paneId={paneId}
              rewind={rewindRowFor(message)}
              live={message === lastMessage ? liveSteps : undefined}
              nowMs={nowMs}
              subagents={subagents}
            />
            {endedTurns.has(message.id) && (
              <TurnFooters
                footers={turnFooters}
                paneId={paneId}
                messageIds={endedTurns.get(message.id) ?? []}
              />
            )}
            {parkedForUser && message === lastMessage && isParkNotice(message) && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    textareaRef.current?.focus()
                    actions.resumeParkedAgent(paneId)
                  }}
                >
                  Resume
                </Button>
              </div>
            )}
          </TranscriptItem>
        ))}
        {showActivity && !activityInSteps && (
          <div className="flex flex-col gap-1">
            <TurnActivityLine activity={activity} />
            {activity.stalled && (
              <StallActions
                className="pl-6"
                onResend={resend}
                onInterruptAndRetry={interruptAndRetry}
              />
            )}
          </div>
        )}
        {chat.setup !== undefined && showsSetup(chat.setup) && (
          <div className="px-1">
            <TabSetupSteps steps={chat.setup} />
          </div>
        )}
        {attention._tag === 'Errored' && retryText !== undefined && (
          <div className="flex px-1">
            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={resend}>
              <RotateCcw />
              Retry
            </Button>
          </div>
        )}
      </ImageGallery>
    </TranscriptScroller>
  )
}

function Pane({
  paneId,
  cwd,
  model,
  backend,
  thinkingLevel,
  permissionMode,
  focusComposer = false,
  projectName,
  fixedSettings = false
}: PaneProps) {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const width = useAtomValue(transcriptWidthAtom)

  const [level, setLevel] = useState<ThinkingLevel>(thinkingLevel ?? DEFAULT_THINKING_LEVEL)
  const [mode, setMode] = useState<PermissionMode>(permissionMode ?? DEFAULT_PERMISSION_MODE)

  const [chosenModel, setChosenModel] = useState(model)
  const catalogState = useServiceAtom(AgentAdaptersUiKey, (ui) => ui.models(backend), undefined)
  const settingsDisabledModes = useServiceAtom(
    AgentAdaptersUiKey,
    (ui) => ui.disabledPermissionModes(backend, cwd),
    NO_PERMISSION_MODES
  )
  const modelOption = (value: string) => findModelOption(catalogState, value)

  function changeModel(next: string): void {
    setChosenModel(next)
    actions.setModel(paneId, next)
    const nextOption = modelOption(next)
    const fitted = fitThinkingLevel(level, thinkingLevelsFor(nextOption))
    if (fitted !== level) changeThinkingLevel(fitted)
    if (disabledPermissionModesFor(settingsDisabledModes, nextOption).includes(mode)) {
      changePermissionMode('default')
    }
  }

  const [shownModelProp, setShownModelProp] = useState(model)
  if (model !== shownModelProp) {
    setShownModelProp(model)
    setChosenModel(model)
  }

  function changeThinkingLevel(next: ThinkingLevel): void {
    setLevel(next)
    actions.setThinkingLevel(paneId, next)
  }

  function changePermissionMode(next: PermissionMode): void {
    setMode(next)
    actions.setPermissionMode(paneId, next)
  }

  const [shownModeProp, setShownModeProp] = useState(permissionMode)
  if (permissionMode !== shownModeProp) {
    setShownModeProp(permissionMode)
    if (permissionMode !== undefined) setMode(permissionMode)
  }

  const thinkingLevels = thinkingLevelsFor(modelOption(chosenModel))

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop guard only, so a file dropped outside the composer does not navigate the window
    <div
      className="flex h-full bg-background text-foreground"
      onDragOver={(event) => {
        if (event.defaultPrevented || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'none'
      }}
      onDrop={(event) => event.preventDefault()}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <PaneIdContext value={paneId}>
          <PaneChat
            key={paneId}
            paneId={paneId}
            cwd={cwd}
            model={chosenModel}
            backend={backend}
            onModelChange={changeModel}
            thinkingLevel={fitThinkingLevel(level, thinkingLevels)}
            thinkingLevels={thinkingLevels}
            onThinkingLevelChange={changeThinkingLevel}
            permissionMode={mode}
            disabledPermissionModes={disabledPermissionModesFor(
              settingsDisabledModes,
              modelOption(chosenModel)
            )}
            onPermissionModeChange={changePermissionMode}
            column={transcriptColumn({ width })}
            columnMax={COLUMN_MAX_PX[width]}
            focusComposer={focusComposer}
            projectName={projectName}
            fixedSettings={fixedSettings}
          />
        </PaneIdContext>
        <ChatBottomPanel paneId={paneId} />
      </div>
      <ChatRightPanel paneId={paneId} />
    </div>
  )
}

export default Pane
