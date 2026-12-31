import type { AttentionState } from '@shared/domain/attention'
import type { ParkCause } from '@shared/domain/parking'
import type { IpcEvent } from '@shared/ipc/contract'
import { describe, expect, it } from 'vitest'
import {
  foldSummary,
  idleSummary,
  markShown,
  NoActivity,
  type RunSummary,
  type RunSummaryStatus,
  StatusFailed,
  StatusFinished,
  StatusIdle,
  StatusNeedsInput,
  StatusParked,
  StatusWorking,
  statusRank,
  subagentsRunningAfterTurn,
  Todo,
  ToolUse
} from './summaries'

const paneId = '10000000-0000-4000-8000-000000000001'
const otherPaneId = '10000000-0000-4000-8000-000000000002'

const idle = idleSummary(paneId, NoActivity.make({}))
const withStatus = (status: RunSummaryStatus): RunSummary => ({ ...idle, status })
const withTodo = (text: string): RunSummary => ({ ...idle, activity: Todo.make({ text }) })

const started = (toolName: string): IpcEvent => ({
  _tag: 'PaneAgentEvent',
  paneId,
  agentEvent: { _tag: 'ToolCallStarted', toolCallId: 'call-1', toolName }
})

const completed = (toolName: string, input: Record<string, unknown>): IpcEvent => ({
  _tag: 'PaneAgentEvent',
  paneId,
  agentEvent: {
    _tag: 'ToolCallCompleted',
    toolCallId: 'call-1',
    toolName,
    input,
    output: '',
    isError: false
  }
})

const attention = (state: AttentionState): IpcEvent => ({
  _tag: 'PaneAttentionChanged',
  paneId,
  attention: state
})

describe('foldSummary activity', () => {
  it('shows the in-progress TodoWrite item by its active form', () => {
    const event = completed('TodoWrite', {
      todos: [
        { content: 'Write tests', status: 'completed', activeForm: 'Writing tests' },
        { content: 'Fix the bug', status: 'in_progress', activeForm: 'Fixing the bug' }
      ]
    })

    expect(foldSummary(idle, event).activity).toEqual(Todo.make({ text: 'Fixing the bug' }))
  })

  it('falls back to the in-progress item content when it has no active form', () => {
    const event = completed('TodoWrite', {
      todos: [{ content: 'Fix the bug', status: 'in_progress' }]
    })

    expect(foldSummary(idle, event).activity).toEqual(Todo.make({ text: 'Fix the bug' }))
  })

  it('shows the TodoWrite call itself when no item is in progress', () => {
    const event = completed('TodoWrite', {
      todos: [{ content: 'Done', status: 'completed', activeForm: 'Doing' }]
    })

    expect(foldSummary(withTodo('Doing'), event).activity).toEqual(
      ToolUse.make({ tool: 'TodoWrite', target: null })
    )
  })

  it('shows a started tool call without a target', () => {
    expect(foldSummary(idle, started('Read')).activity).toEqual(
      ToolUse.make({ tool: 'Read', target: null })
    )
  })

  it('shows a completed tool call with its file path as target', () => {
    const event = completed('Edit', { file_path: 'src/app.tsx', old_string: 'a' })

    expect(foldSummary(idle, event).activity).toEqual(
      ToolUse.make({ tool: 'Edit', target: 'src/app.tsx' })
    )
  })

  it('prefers command over pattern when both are present', () => {
    const event = completed('Custom', { pattern: '*.ts', command: 'pnpm test' })

    expect(foldSummary(idle, event).activity).toEqual(
      ToolUse.make({ tool: 'Custom', target: 'pnpm test' })
    )
  })

  it('shows no target when the input has none of the target fields', () => {
    const event = completed('Task', { description: 'explore' })

    expect(foldSummary(idle, event).activity).toEqual(ToolUse.make({ tool: 'Task', target: null }))
  })

  it('keeps a todo line when another tool starts', () => {
    expect(foldSummary(withTodo('Fixing the bug'), started('Read')).activity).toEqual(
      Todo.make({ text: 'Fixing the bug' })
    )
  })

  it('keeps a todo line when another tool completes', () => {
    expect(
      foldSummary(withTodo('Fixing the bug'), completed('Read', { file_path: 'a.ts' })).activity
    ).toEqual(Todo.make({ text: 'Fixing the bug' }))
  })

  it('ignores events for another pane', () => {
    expect(foldSummary(idle, { ...started('Read'), paneId: otherPaneId } as IpcEvent)).toBe(idle)
  })

  it('keeps the activity when a subagent starts a tool call', () => {
    const reading = foldSummary(idle, started('Read'))
    const nested: IpcEvent = {
      _tag: 'PaneAgentEvent',
      paneId,
      agentEvent: {
        _tag: 'ToolCallStarted',
        toolCallId: 'call-2',
        toolName: 'Bash',
        parentToolCallId: 'call-1'
      }
    }

    expect(foldSummary(reading, nested)).toEqual(reading)
  })

  it('keeps the activity when a subagent completes a TodoWrite call', () => {
    const reading = foldSummary(idle, started('Read'))
    const nested: IpcEvent = {
      _tag: 'PaneAgentEvent',
      paneId,
      agentEvent: {
        _tag: 'ToolCallCompleted',
        toolCallId: 'call-2',
        toolName: 'TodoWrite',
        input: { todos: [{ content: 'Fix the bug', status: 'in_progress' }] },
        output: '',
        isError: false,
        parentToolCallId: 'call-1'
      }
    }

    expect(foldSummary(reading, nested)).toEqual(reading)
  })
})

describe('foldSummary status', () => {
  it('becomes working when user messages are sent', () => {
    const event: IpcEvent = { _tag: 'PaneUserMessagesSent', paneId, messages: [] }

    expect(foldSummary(withStatus(StatusFinished.make({})), event).status).toEqual(
      StatusWorking.make({})
    )
  })

  it('needs input with the tool and target when a permission is requested', () => {
    const event = attention({
      _tag: 'AwaitingPermission',
      request: {
        _tag: 'PermissionRequest',
        requestId: 'r',
        toolName: 'Bash',
        input: { command: 'rm -rf out' }
      }
    })

    expect(foldSummary(idle, event).status).toMatchObject({ reason: 'Allow Bash rm -rf out?' })
  })

  it('needs input with the first question text when the agent asks a question', () => {
    const question = (text: string) => ({
      question: text,
      header: 'h',
      options: [],
      multiSelect: false
    })
    const event = attention({
      _tag: 'AwaitingPermission',
      request: {
        _tag: 'ClarifyingQuestion',
        requestId: 'r',
        questions: [question('Which branch?'), question('Why?')]
      }
    })

    expect(foldSummary(idle, event).status).toMatchObject({ reason: 'Which branch?' })
  })

  it('needs input to review the plan when a plan review is requested', () => {
    const event = attention({
      _tag: 'AwaitingPermission',
      request: { _tag: 'PlanReview', requestId: 'r', plan: 'p' }
    })

    expect(foldSummary(idle, event).status).toMatchObject({ reason: 'Review the plan' })
  })

  it('carries the pending request so a pane shown later can still answer it', () => {
    const request = { _tag: 'PlanReview', requestId: 'r', plan: 'p' } as const
    const event = attention({ _tag: 'AwaitingPermission', request })

    expect(foldSummary(idle, event).status).toMatchObject({ request })
  })

  it('drops the pending request when it resolves to idle', () => {
    const awaiting = foldSummary(
      idle,
      attention({
        _tag: 'AwaitingPermission',
        request: { _tag: 'PlanReview', requestId: 'r', plan: 'p' }
      })
    )

    expect(foldSummary(awaiting, attention({ _tag: 'Idle' })).status).toEqual(
      StatusWorking.make({})
    )
  })

  it('holds the latest context usage reading', () => {
    const usage = { totalTokens: 41_000, maxTokens: 200_000 }
    const first = foldSummary(idle, {
      _tag: 'PaneContextUsageChanged',
      paneId,
      usage: { totalTokens: 9_000, maxTokens: 200_000 }
    })

    const result = foldSummary(first, { _tag: 'PaneContextUsageChanged', paneId, usage })

    expect(result.contextUsage).toEqual(usage)
  })

  it('returns to working when a pending request resolves to idle', () => {
    const summary = withStatus(StatusNeedsInput.make({ reason: 'Review the plan' }))

    expect(foldSummary(summary, attention({ _tag: 'Idle' })).status).toEqual(StatusWorking.make({}))
  })

  it('stays finished when the supervisor settles completed to idle', () => {
    const summary = withStatus(StatusFinished.make({}))

    expect(foldSummary(summary, attention({ _tag: 'Idle' })).status).toEqual(
      StatusFinished.make({})
    )
  })

  it('becomes finished when the turn completes', () => {
    expect(
      foldSummary(withStatus(StatusWorking.make({})), attention({ _tag: 'Completed' })).status
    ).toEqual(StatusFinished.make({}))
  })

  it('fails with the error message when the session errors', () => {
    const event = attention({ _tag: 'Errored', error: { message: 'rate limited' } })

    expect(foldSummary(idle, event).status).toEqual(StatusFailed.make({ reason: 'rate limited' }))
  })

  it('fails with the error message when the session crashes', () => {
    const event = attention({ _tag: 'Crashed', error: { message: 'process exited' } })

    expect(foldSummary(idle, event).status).toEqual(StatusFailed.make({ reason: 'process exited' }))
  })
})

describe('markShown', () => {
  it('turns finished into idle', () => {
    expect(markShown(withStatus(StatusFinished.make({}))).status).toEqual(StatusIdle.make({}))
  })

  it('leaves a needs-input status unchanged', () => {
    const summary = withStatus(StatusNeedsInput.make({ reason: 'Review the plan' }))

    expect(markShown(summary)).toBe(summary)
  })
})

describe('statusRank', () => {
  it('orders needs input, failed, parked, working, finished, idle', () => {
    const statuses: ReadonlyArray<RunSummaryStatus> = [
      StatusIdle.make({}),
      StatusWorking.make({}),
      StatusParked.make({ until: 0, resumedBy: 'dia' }),
      StatusFailed.make({ reason: 'x' }),
      StatusFinished.make({}),
      StatusNeedsInput.make({ reason: 'y' })
    ]

    const sorted = [...statuses]
      .sort((a, b) => statusRank(a) - statusRank(b))
      .map((status) => status._tag)

    expect(sorted).toEqual([
      'StatusNeedsInput',
      'StatusFailed',
      'StatusParked',
      'StatusWorking',
      'StatusFinished',
      'StatusIdle'
    ])
  })
})

describe('foldSummary — turn status', () => {
  const turnStatus = (label: string | null): IpcEvent => ({
    _tag: 'PaneTurnStatusChanged',
    paneId,
    label
  })
  const retrying = foldSummary(
    withTodo('Writing tests'),
    turnStatus('Retrying (attempt 2 of 10) in 4s, 529')
  )

  it('carries the turn’s named state while keeping the activity line', () => {
    expect(retrying).toEqual({
      ...withTodo('Writing tests'),
      turnStatus: 'Retrying (attempt 2 of 10) in 4s, 529'
    })
  })

  it('drops the named state when the session clears it', () => {
    expect(foldSummary(retrying, turnStatus(null))).toEqual(withTodo('Writing tests'))
  })

  it('drops the named state when the user sends the next messages', () => {
    const event: IpcEvent = { _tag: 'PaneUserMessagesSent', paneId, messages: [] }
    expect(foldSummary(retrying, event).turnStatus).toBeUndefined()
  })

  it('ignores a turn status for another pane', () => {
    const event: IpcEvent = { _tag: 'PaneTurnStatusChanged', paneId: otherPaneId, label: 'x' }
    expect(foldSummary(idle, event)).toBe(idle)
  })
})

describe('foldSummary — parked agents', () => {
  const limit = { _tag: 'UsageLimit' as const, resetsAt: 1000 }
  const parkedToResume = attention({ _tag: 'ParkedToResume', cause: limit, resumesAt: 6000 })
  const parkedUntilReset = attention({ _tag: 'ParkedUntilReset', cause: limit, resetsAt: 1000 })
  const parkedForUser = (cause: ParkCause) => attention({ _tag: 'ParkedForUser', cause })
  const sent: IpcEvent = { _tag: 'PaneUserMessagesSent', paneId, messages: [] }

  it('shows an agent dia resumes as parked until its resume time', () => {
    const folded = foldSummary(withStatus(StatusWorking.make({})), parkedToResume)
    expect(folded.status).toEqual(StatusParked.make({ until: 6000, resumedBy: 'dia' }))
    expect(folded.parked).toEqual(limit)
  })

  it('shows an agent the user resumes as parked until its reset, not as needing input', () => {
    const folded = foldSummary(withStatus(StatusWorking.make({})), parkedUntilReset)
    expect(folded.status).toEqual(StatusParked.make({ until: 1000, resumedBy: 'user' }))
    expect(folded.parked).toEqual(limit)
  })

  it('shows an agent parked for the user after a usage limit as needing input', () => {
    const folded = foldSummary(withStatus(StatusWorking.make({})), parkedForUser(limit))
    expect(folded.status).toEqual(StatusNeedsInput.make({ reason: 'Usage limit reached' }))
    expect(folded.parked).toEqual(limit)
  })

  it('shows a signed-out agent as needing input', () => {
    const folded = foldSummary(
      withStatus(StatusWorking.make({})),
      parkedForUser({ _tag: 'SignedOut' })
    )
    expect(folded.status).toEqual(StatusNeedsInput.make({ reason: 'Claude Code is not signed in' }))
  })

  it('becomes working with no parked cause when the resume sends its message', () => {
    const folded = foldSummary(foldSummary(idle, parkedForUser(limit)), sent)
    expect(folded.status).toEqual(StatusWorking.make({}))
    expect(folded.parked).toBeUndefined()
  })

  it('stays working when the resumed turn reaches idle attention', () => {
    const resumed = foldSummary(foldSummary(idle, parkedForUser(limit)), sent)
    expect(foldSummary(resumed, attention({ _tag: 'Idle' })).status).toEqual(StatusWorking.make({}))
  })

  it('becomes idle when an interrupt leaves a parked state', () => {
    for (const parked of [parkedToResume, parkedUntilReset, parkedForUser(limit)]) {
      const folded = foldSummary(foldSummary(idle, parked), attention({ _tag: 'Idle' }))
      expect(folded.status).toEqual(StatusIdle.make({}))
      expect(folded.parked).toBeUndefined()
    }
  })

  it('drops the parked cause when the agent later fails', () => {
    const folded = foldSummary(
      foldSummary(idle, parkedForUser(limit)),
      attention({ _tag: 'Crashed', error: { message: 'gone' } })
    )
    expect(folded.parked).toBeUndefined()
  })
})

describe('foldSummary — subagents running after the turn', () => {
  const agentStarted = (toolCallId: string, parentToolCallId?: string): IpcEvent => ({
    _tag: 'PaneAgentEvent',
    paneId,
    agentEvent: {
      _tag: 'ToolCallStarted',
      toolCallId,
      toolName: 'Agent',
      ...(parentToolCallId === undefined ? {} : { parentToolCallId })
    }
  })
  const agentCompleted = (toolCallId: string): IpcEvent => ({
    _tag: 'PaneAgentEvent',
    paneId,
    agentEvent: {
      _tag: 'ToolCallCompleted',
      toolCallId,
      toolName: 'Agent',
      input: {},
      output: 'done',
      isError: false
    }
  })
  const turnCompleted = attention({ _tag: 'Completed' })
  const messagesSent: IpcEvent = { _tag: 'PaneUserMessagesSent', paneId, messages: [] }
  const fold = (events: ReadonlyArray<IpcEvent>, from: RunSummary = idle): RunSummary =>
    events.reduce(foldSummary, from)

  it('stays working with one subagent counted when the turn ends while it runs', () => {
    const summary = fold([messagesSent, agentStarted('agent-1'), turnCompleted])

    expect(summary.status).toEqual(StatusWorking.make({}))
    expect(subagentsRunningAfterTurn(summary)).toBe(1)
  })

  it('becomes finished when the last subagent completes after the turn ended', () => {
    const summary = fold([
      messagesSent,
      agentStarted('agent-1'),
      turnCompleted,
      agentCompleted('agent-1')
    ])

    expect(summary.status).toEqual(StatusFinished.make({}))
    expect(subagentsRunningAfterTurn(summary)).toBeUndefined()
  })

  it('becomes finished at the turn end when every subagent completed during the turn', () => {
    const summary = fold([
      messagesSent,
      agentStarted('agent-1'),
      agentCompleted('agent-1'),
      turnCompleted
    ])

    expect(summary.status).toEqual(StatusFinished.make({}))
  })

  it('counts no subagent while the turn still runs', () => {
    const summary = fold([messagesSent, agentStarted('agent-1')])

    expect(summary.status).toEqual(StatusWorking.make({}))
    expect(subagentsRunningAfterTurn(summary)).toBeUndefined()
  })

  it('ignores an Agent call a subagent started', () => {
    const summary = fold([messagesSent, agentStarted('agent-2', 'agent-1'), turnCompleted])

    expect(summary.status).toEqual(StatusFinished.make({}))
  })

  it('counts down and stays working while another subagent still runs', () => {
    const twoRunning = fold([
      messagesSent,
      agentStarted('agent-1'),
      agentStarted('agent-2'),
      turnCompleted
    ])
    const oneRunning = foldSummary(twoRunning, agentCompleted('agent-1'))

    expect(subagentsRunningAfterTurn(twoRunning)).toBe(2)
    expect(subagentsRunningAfterTurn(oneRunning)).toBe(1)
    expect(oneRunning.status).toEqual(StatusWorking.make({}))
  })

  it('counts a repeated start of the same call once', () => {
    const summary = fold([
      messagesSent,
      agentStarted('agent-1'),
      agentStarted('agent-1'),
      turnCompleted
    ])

    expect(subagentsRunningAfterTurn(summary)).toBe(1)
  })

  it('counts no subagent once the user sends the next messages', () => {
    const summary = fold([messagesSent, agentStarted('agent-1'), turnCompleted, messagesSent])

    expect(summary.status).toEqual(StatusWorking.make({}))
    expect(subagentsRunningAfterTurn(summary)).toBeUndefined()
  })

  it('fails and forgets the subagents when the session errors', () => {
    const summary = fold([
      messagesSent,
      agentStarted('agent-1'),
      turnCompleted,
      attention({ _tag: 'Errored', error: { message: 'rate limited' } })
    ])

    expect(summary.status).toEqual(StatusFailed.make({ reason: 'rate limited' }))
    expect(summary.subagents).toBeUndefined()
  })

  it('leaves the status alone when a call it does not track completes', () => {
    const working = fold([messagesSent, agentStarted('agent-1'), turnCompleted])

    expect(foldSummary(working, agentCompleted('agent-9'))).toEqual(working)
  })
})
