// @effect-diagnostics-next-line nodeBuiltinImport:off -- the SDK types session UUIDs with Node's UUID template type.
import type { UUID } from 'node:crypto'
import type { SDKMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { OutboundMessage } from '@dia-plugin/dia-agent-adapters/session'
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { makeSessionEventReducer } from './reducer'

type StreamEvent = Extract<SDKMessage, { type: 'stream_event' }>['event']
type AssistantContent = Extract<SDKMessage, { type: 'assistant' }>['message']['content']
type UserContent = Extract<SDKMessage, { type: 'user' }>['message']['content']

const streamEvent = (event: StreamEvent): SDKMessage => ({
  type: 'stream_event',
  event,
  parent_tool_use_id: null,
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: 'test-session'
})

const textDelta = (index: number, text: string): SDKMessage =>
  streamEvent({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })

const toolUseStart = (index: number, id: string, name: string): SDKMessage =>
  streamEvent({
    type: 'content_block_start',
    index,
    content_block: { type: 'tool_use', id, name, input: {} }
  })

const inputJsonDelta = (index: number, partialJson: string): SDKMessage =>
  streamEvent({
    type: 'content_block_delta',
    index,
    delta: { type: 'input_json_delta', partial_json: partialJson }
  })

const thinkingDelta = (index: number, thinking: string): SDKMessage =>
  streamEvent({
    type: 'content_block_delta',
    index,
    delta: { type: 'thinking_delta', thinking, estimated_tokens: null }
  })

const blockStop = (index: number): SDKMessage => streamEvent({ type: 'content_block_stop', index })

const assistantMessage = (content: AssistantContent): SDKMessage => ({
  type: 'assistant',
  parent_tool_use_id: null,
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: 'test-session',
  message: {
    id: 'test-message',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5',
    content,
    container: null,
    context_management: null,
    diagnostics: null,
    stop_details: null,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation: null,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      inference_geo: null,
      iterations: null,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: null,
      speed: null,
      fallback_credit: null
    }
  }
})

const userMessage = (content: UserContent): SDKMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { role: 'user', content }
})

const replayedUserPrompt = (text: string, uuid: string): SDKMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  uuid: uuid as UUID,
  session_id: 'test-session',
  message: { role: 'user', content: text }
})

const userMessageWithUuid = (content: UserContent, uuid: string): SDKMessage => ({
  type: 'user',
  parent_tool_use_id: null,
  uuid: uuid as UUID,
  session_id: 'test-session',
  message: { role: 'user', content }
})

const toolResult = (
  toolUseId: string,
  options?: {
    content?: Extract<UserContent[number], { type: 'tool_result' }>['content']
    isError?: boolean
  }
): Exclude<UserContent, string> => [
  {
    type: 'tool_result',
    tool_use_id: toolUseId,
    ...(options?.content !== undefined ? { content: options.content } : {}),
    ...(options?.isError !== undefined ? { is_error: options.isError } : {})
  }
]

const systemInit = (slashCommands: string[], sessionId = 'test-session'): SDKMessage => ({
  type: 'system',
  subtype: 'init',
  apiKeySource: 'user',
  claude_code_version: '2.1.0',
  cwd: '/repo',
  tools: [],
  mcp_servers: [],
  model: 'claude-sonnet-5',
  permissionMode: 'default',
  slash_commands: slashCommands,
  output_style: 'default',
  skills: [],
  plugins: [],
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: sessionId
})

const commandsChanged = (commands: ReadonlyArray<SlashCommand>): SDKMessage => ({
  type: 'system',
  subtype: 'commands_changed',
  commands: [...commands],
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: 'test-session'
})

const compactBoundary = (
  trigger: 'manual' | 'auto',
  preTokens: number,
  postTokens?: number
): SDKMessage => ({
  type: 'system',
  subtype: 'compact_boundary',
  compact_metadata: {
    trigger,
    pre_tokens: preTokens,
    ...(postTokens !== undefined ? { post_tokens: postTokens } : {})
  },
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: 'test-session'
})

const conversationReset = (newConversationId: UUID): SDKMessage => ({
  type: 'conversation_reset',
  new_conversation_id: newConversationId,
  uuid: '00000000-0000-0000-0000-000000000000',
  session_id: 'test-session'
})

const runContinuing = (
  continuesFrom: Option.Option<string>,
  messages: ReadonlyArray<SDKMessage>
): OutboundMessage[] => {
  const reducer = makeSessionEventReducer(continuesFrom)
  return messages.flatMap((message) => [...reducer.step(message)])
}

const run = (messages: ReadonlyArray<SDKMessage>): OutboundMessage[] =>
  runContinuing(Option.none(), messages)

const textDeltas = (emitted: ReadonlyArray<OutboundMessage>): string[] =>
  emitted.flatMap((message) => (message._tag === 'AssistantTextDelta' ? [message.text] : []))

const toolCompletions = (
  emitted: ReadonlyArray<OutboundMessage>
): Extract<OutboundMessage, { _tag: 'ToolCallCompleted' }>[] =>
  emitted.flatMap((message) => (message._tag === 'ToolCallCompleted' ? [message] : []))

const thinkingDeltas = (emitted: ReadonlyArray<OutboundMessage>): string[] =>
  emitted.flatMap((message) => (message._tag === 'AssistantThinkingDelta' ? [message.text] : []))

const checkpoints = (emitted: ReadonlyArray<OutboundMessage>): string[] =>
  emitted.flatMap((message) =>
    message._tag === 'CheckpointAvailable' ? [message.messageUuid] : []
  )

describe('makeSessionEventReducer — assistant text streaming (T1)', () => {
  it('accumulates text deltas in arrival order into the intended message text', () => {
    const chunks = ['The ', 'quick ', 'brown ', 'fox']
    const expectedText = 'The quick brown fox'

    const emitted = run(chunks.map((chunk, index) => textDelta(index, chunk)))

    expect(textDeltas(emitted)).toEqual(chunks)
    expect(textDeltas(emitted).join('')).toBe(expectedText)
  })

  it('reconstructs the same text from deltas as the non-streamed assistant message reports', () => {
    const expectedText = 'The quick brown fox'
    const messages: SDKMessage[] = [
      textDelta(0, 'The '),
      textDelta(0, 'quick '),
      textDelta(0, 'brown '),
      textDelta(0, 'fox'),
      assistantMessage([{ type: 'text', text: expectedText, citations: null }])
    ]

    const emitted = run(messages)
    const complete = emitted.find((message) => message._tag === 'AssistantMessageReceived')

    expect(textDeltas(emitted).join('')).toBe(expectedText)
    expect(complete).toEqual({
      _tag: 'AssistantMessageReceived',
      message: { role: 'assistant', content: expectedText },
      sourceId: '00000000-0000-0000-0000-000000000000'
    })
  })

  it('excludes tool-input deltas from the accumulated assistant text', () => {
    const messages: SDKMessage[] = [
      textDelta(0, 'before'),
      toolUseStart(1, 'tool-1', 'Read'),
      inputJsonDelta(1, '{"file_path":"/x"}'),
      textDelta(0, 'after')
    ]

    expect(textDeltas(run(messages)).join('')).toBe('beforeafter')
  })
})

describe('makeSessionEventReducer — extended thinking streaming', () => {
  it('emits one AssistantThinkingDelta per thinking_delta, preserving text and arrival order', () => {
    const chunks = ['Let me ', 'consider ', 'the options']

    const emitted = run(chunks.map((chunk, index) => thinkingDelta(index, chunk)))

    expect(thinkingDeltas(emitted)).toEqual(chunks)
  })

  it('keeps thinking deltas out of the accumulated assistant text stream', () => {
    const messages: SDKMessage[] = [
      thinkingDelta(0, 'reasoning about it'),
      textDelta(1, 'the answer')
    ]

    const emitted = run(messages)

    expect(thinkingDeltas(emitted)).toEqual(['reasoning about it'])
    expect(textDeltas(emitted)).toEqual(['the answer'])
  })
})

describe('makeSessionEventReducer — tool input accumulation (T4)', () => {
  it('accumulates input_json_delta chunks into parsed input matching ToolCallCompleted.input', () => {
    const expectedInput = { file_path: '/a/b.ts', limit: 100 }
    const jsonChunks = ['{"file_path":"/a', '/b.ts","lim', 'it":100}']

    const messages: SDKMessage[] = [
      toolUseStart(0, 'tool-1', 'Read'),
      ...jsonChunks.map((chunk) => inputJsonDelta(0, chunk)),
      blockStop(0),
      userMessage(toolResult('tool-1'))
    ]

    const completions = toolCompletions(run(messages))

    expect(completions).toEqual([
      {
        _tag: 'ToolCallCompleted',
        toolCallId: 'tool-1',
        toolName: 'Read',
        input: expectedInput,
        output: '',
        isError: false
      }
    ])
  })

  it('reports an empty input object for a tool call that streamed no input chunks', () => {
    const messages: SDKMessage[] = [
      toolUseStart(0, 'tool-1', 'Glob'),
      blockStop(0),
      userMessage(toolResult('tool-1'))
    ]

    expect(toolCompletions(run(messages))[0]?.input).toEqual({})
  })

  it('reports the parsed input as soon as it finishes streaming, before the tool runs', () => {
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Bash'),
      inputJsonDelta(0, '{"command":"ls"}'),
      blockStop(0)
    ])

    expect(emitted).toContainEqual({
      _tag: 'ToolCallUpdated',
      toolCallId: 'tool-1',
      input: { command: 'ls' }
    })
  })

  it('defers completion until the tool result arrives, not when input finishes streaming', () => {
    const beforeResult = run([
      toolUseStart(0, 'tool-1', 'Bash'),
      inputJsonDelta(0, '{"command":"ls"}'),
      blockStop(0)
    ])
    expect(toolCompletions(beforeResult)).toHaveLength(0)

    const throughResult = run([
      toolUseStart(0, 'tool-1', 'Bash'),
      inputJsonDelta(0, '{"command":"ls"}'),
      blockStop(0),
      userMessage(toolResult('tool-1'))
    ])
    expect(toolCompletions(throughResult)).toHaveLength(1)
  })

  it('correlates each tool result to its originating call by id, regardless of result order', () => {
    const messages: SDKMessage[] = [
      toolUseStart(0, 'tool-read', 'Read'),
      inputJsonDelta(0, '{"file_path":"/a"}'),
      blockStop(0),
      toolUseStart(1, 'tool-bash', 'Bash'),
      inputJsonDelta(1, '{"command":"ls"}'),
      blockStop(1),
      userMessage([
        { type: 'tool_result', tool_use_id: 'tool-bash' },
        { type: 'tool_result', tool_use_id: 'tool-read' }
      ])
    ]

    const completions = toolCompletions(run(messages))

    expect(completions).toEqual([
      {
        _tag: 'ToolCallCompleted',
        toolCallId: 'tool-bash',
        toolName: 'Bash',
        input: { command: 'ls' },
        output: '',
        isError: false
      },
      {
        _tag: 'ToolCallCompleted',
        toolCallId: 'tool-read',
        toolName: 'Read',
        input: { file_path: '/a' },
        output: '',
        isError: false
      }
    ])
  })

  it('emits ToolCallStarted with the tool name when the tool block begins', () => {
    const emitted = run([toolUseStart(0, 'tool-1', 'Read')])

    expect(emitted).toEqual([{ _tag: 'ToolCallStarted', toolCallId: 'tool-1', toolName: 'Read' }])
  })
})

describe('makeSessionEventReducer — slash commands and session lifecycle', () => {
  it('emits only SessionStarted on init, leaving the command list to the warm-up', () => {
    const emitted = run([systemInit(['compact', 'clear'])])

    expect(emitted).toEqual([{ _tag: 'SessionStarted', sessionId: 'test-session' }])
  })

  it('reports the slash-command list with descriptions from a commands_changed message', () => {
    const emitted = run([
      commandsChanged([
        { name: 'compact', description: 'Compact history', argumentHint: '[instructions]' }
      ])
    ])

    expect(emitted).toEqual([
      {
        _tag: 'SlashCommandsAvailable',
        commands: [
          {
            name: 'compact',
            description: 'Compact history',
            argumentHint: '[instructions]',
            aliases: []
          }
        ]
      }
    ])
  })

  it('keeps the aliases a commands_changed message reports for a command', () => {
    const emitted = run([
      commandsChanged([
        {
          name: 'productivity-skills:get-aligned',
          description: '',
          argumentHint: '',
          aliases: ['get-aligned']
        }
      ])
    ])

    expect(emitted).toEqual([
      {
        _tag: 'SlashCommandsAvailable',
        commands: [
          {
            name: 'productivity-skills:get-aligned',
            description: '',
            argumentHint: '',
            aliases: ['get-aligned']
          }
        ]
      }
    ])
  })

  it('reports a compaction boundary with its manual trigger and token span', () => {
    const emitted = run([compactBoundary('manual', 1842, 500)])

    expect(emitted).toEqual([
      { _tag: 'ConversationCompacted', trigger: 'manual', preTokens: 1842, postTokens: 500 }
    ])
  })

  it('omits postTokens when the compaction boundary does not report them', () => {
    const emitted = run([compactBoundary('auto', 900)])

    expect(emitted).toEqual([{ _tag: 'ConversationCompacted', trigger: 'auto', preTokens: 900 }])
  })

  it('surfaces a conversation reset carrying the new conversation id to persist', () => {
    const emitted = run([conversationReset('11111111-1111-4111-8111-111111111111')])

    expect(emitted).toEqual([
      { _tag: 'ConversationReset', newSessionId: '11111111-1111-4111-8111-111111111111' }
    ])
  })
})

describe('makeSessionEventReducer — tool output capture', () => {
  const completeCall = (result: ReturnType<typeof toolResult>) =>
    toolCompletions(run([toolUseStart(0, 'tool-1', 'Bash'), blockStop(0), userMessage(result)]))[0]

  it('names the user message that carried the result as the completion source', () => {
    const [completion] = toolCompletions(
      run([
        toolUseStart(0, 'tool-1', 'Bash'),
        blockStop(0),
        userMessageWithUuid(toolResult('tool-1', { content: 'ok' }), 'result-carrier')
      ])
    )

    expect(completion?.sourceId).toBe('result-carrier')
  })

  it('gives no source to a call the turn end completes without a result', () => {
    const [completion] = toolCompletions(
      run([
        toolUseStart(0, 'tool-1', 'Bash'),
        blockStop(0),
        sdkMessage({ type: 'result', subtype: 'success', is_error: false })
      ])
    )

    expect(completion?.output).toBe('')
    expect(completion?.sourceId).toBeUndefined()
  })

  it('completes a call whose input never finished streaming when the turn ends', () => {
    const completions = toolCompletions(
      run([
        toolUseStart(0, 'tool-agent', 'Agent'),
        sdkMessage({ type: 'result', subtype: 'success', is_error: false })
      ])
    )

    expect(completions.map((completion) => completion.toolCallId)).toEqual(['tool-agent'])
  })

  it('captures string tool_result content as the completion output', () => {
    const completion = completeCall(toolResult('tool-1', { content: 'hello world' }))

    expect(completion?.output).toBe('hello world')
    expect(completion?.isError).toBe(false)
  })

  it('flattens an array of text content blocks into the output', () => {
    const completion = completeCall(
      toolResult('tool-1', {
        content: [
          { type: 'text', text: 'first ' },
          { type: 'text', text: 'second' }
        ]
      })
    )

    expect(completion?.output).toBe('first second')
  })

  it('names the image file a Read returned', () => {
    const [completion] = toolCompletions(
      run([
        toolUseStart(0, 'tool-read', 'Read'),
        inputJsonDelta(0, '{"file_path":"C:/shots/login.png"}'),
        blockStop(0),
        userMessage(
          toolResult('tool-read', {
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
            ]
          })
        )
      ])
    )

    expect(completion?.imagePaths).toEqual(['C:/shots/login.png'])
  })

  it('leaves imagePaths out when a result shows no image', () => {
    const completion = completeCall(toolResult('tool-1', { content: 'hello world' }))

    expect(completion).not.toHaveProperty('imagePaths')
  })

  it('flags a failed or denied result via isError', () => {
    const completion = completeCall(
      toolResult('tool-1', { content: 'permission denied', isError: true })
    )

    expect(completion?.isError).toBe(true)
    expect(completion?.output).toBe('permission denied')
  })
})

describe('makeSessionEventReducer — file-checkpoint anchoring', () => {
  it('emits CheckpointAvailable carrying the uuid of a replayed user prompt turn', () => {
    const uuid = 'ckpt-1111-4111-8111-111111111111'

    const emitted = run([replayedUserPrompt('Refactor the auth module', uuid)])

    expect(emitted).toEqual([{ _tag: 'CheckpointAvailable', messageUuid: uuid }])
  })

  it('emits CheckpointAvailable for a replayed user prompt made of text and image blocks', () => {
    const uuid = 'ckpt-2222-4222-8222-222222222222'
    const image = {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: 'image/png' as const, data: 'AAA' }
    }

    const emitted = run([
      userMessageWithUuid([{ type: 'text', text: 'what is wrong here?' }, image], uuid)
    ])

    expect(checkpoints(emitted)).toEqual([uuid])
  })

  it('emits no CheckpointAvailable for a user prompt turn without a uuid (replay disabled)', () => {
    const emitted = run([userMessage('Refactor the auth module')])

    expect(checkpoints(emitted)).toEqual([])
  })

  it('carries the preceding assistant uuid as resumeAnchorUuid', () => {
    const uuid = 'ckpt-1111-4111-8111-111111111111'

    const emitted = run([
      replayedUserPrompt('first prompt', 'ckpt-0000-4000-8000-000000000000'),
      assistantMessage([{ type: 'text', text: 'a reply', citations: null }]),
      replayedUserPrompt('second prompt', uuid)
    ])

    expect(emitted).toContainEqual({
      _tag: 'CheckpointAvailable',
      messageUuid: uuid,
      resumeAnchorUuid: '00000000-0000-0000-0000-000000000000'
    })
  })

  it('omits resumeAnchorUuid on the first turn (no preceding assistant)', () => {
    const uuid = 'ckpt-1111-4111-8111-111111111111'

    const emitted = run([replayedUserPrompt('first prompt', uuid)])

    expect(emitted).toEqual([{ _tag: 'CheckpointAvailable', messageUuid: uuid }])
  })

  it('anchors the first turn of a continued conversation to the message it continues from', () => {
    const continuesFrom = 'asst-9999-4999-8999-999999999999'
    const uuid = 'ckpt-1111-4111-8111-111111111111'

    const emitted = runContinuing(Option.some(continuesFrom), [
      replayedUserPrompt('first prompt after a restart', uuid)
    ])

    expect(emitted).toEqual([
      { _tag: 'CheckpointAvailable', messageUuid: uuid, resumeAnchorUuid: continuesFrom }
    ])
  })

  it('anchors a later turn of a continued conversation to the newest assistant message', () => {
    const uuid = 'ckpt-1111-4111-8111-111111111111'

    const emitted = runContinuing(Option.some('asst-9999-4999-8999-999999999999'), [
      assistantMessage([{ type: 'text', text: 'a reply', citations: null }]),
      replayedUserPrompt('second prompt after a restart', uuid)
    ])

    expect(emitted).toContainEqual({
      _tag: 'CheckpointAvailable',
      messageUuid: uuid,
      resumeAnchorUuid: '00000000-0000-0000-0000-000000000000'
    })
  })

  it('does not treat a tool-result user message as a checkpoint even when it carries a uuid', () => {
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Read'),
      blockStop(0),
      userMessageWithUuid(toolResult('tool-1', { content: 'ok' }), 'tr-2222-4222-8222-222222222222')
    ])

    expect(checkpoints(emitted)).toEqual([])
    expect(toolCompletions(emitted)).toHaveLength(1)
  })
})

const NO_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0
}

const sdkMessage = (fields: Record<string, unknown>): SDKMessage =>
  ({
    uuid: '00000000-0000-0000-0000-000000000000',
    session_id: 'test-session',
    ...(fields.type === 'result' ? { usage: NO_USAGE } : {}),
    ...fields
  }) as unknown as SDKMessage

const system = (subtype: string, fields: Record<string, unknown> = {}): SDKMessage =>
  sdkMessage({ type: 'system', subtype, ...fields })

const stepOnce = (message: SDKMessage): ReadonlyArray<OutboundMessage> =>
  makeSessionEventReducer(Option.none()).step(message)

describe('makeSessionEventReducer — activity line states', () => {
  it('names an API retry with its attempt, delay rounded up to whole seconds, and HTTP status', () => {
    const emitted = stepOnce(
      system('api_retry', { attempt: 2, max_retries: 10, retry_delay_ms: 3200, error_status: 529 })
    )
    expect(emitted).toEqual([
      { _tag: 'TurnStatusChanged', label: 'Retrying (attempt 2 of 10) in 4s, 529' }
    ])
  })

  it('names a retry after a connection error, which has no HTTP status', () => {
    const emitted = stepOnce(
      system('api_retry', { attempt: 1, max_retries: 10, retry_delay_ms: 1000, error_status: null })
    )
    expect(emitted).toEqual([
      { _tag: 'TurnStatusChanged', label: 'Retrying (attempt 1 of 10) in 1s, connection error' }
    ])
  })

  it('names compaction while it runs and ends the state when the status clears', () => {
    const reducer = makeSessionEventReducer(Option.none())
    expect(reducer.step(system('status', { status: 'compacting' }))).toEqual([
      { _tag: 'TurnStatusChanged', label: 'Compacting conversation' }
    ])
    expect(reducer.step(system('status', { status: null }))).toEqual([
      { _tag: 'TurnStatusChanged', label: null }
    ])
  })

  it('records a failed compaction in the transcript with its error', () => {
    const emitted = stepOnce(
      system('status', { status: null, compact_result: 'failed', compact_error: 'prompt too long' })
    )
    expect(emitted).toContainEqual({
      _tag: 'SessionNotice',
      text: 'Compaction failed: prompt too long'
    })
  })

  it('reports a failed compaction with its error', () => {
    const emitted = stepOnce(
      system('status', { status: null, compact_result: 'failed', compact_error: 'prompt too long' })
    )
    expect(emitted).toContainEqual({
      _tag: 'CompactionFailed',
      failure: { reason: 'failed', message: 'Compaction failed: prompt too long' }
    })
  })

  it('reports a conversation too short to compact as nothing to compact', () => {
    const emitted = stepOnce(
      system('status', {
        status: null,
        compact_result: 'failed',
        compact_error: 'Not enough messages to compact.'
      })
    )
    expect(emitted).toContainEqual({
      _tag: 'CompactionFailed',
      failure: { reason: 'nothingToCompact', message: 'Not enough messages to compact.' }
    })
  })

  it('shows the thinking-token estimate in thousands above 999 tokens', () => {
    const emitted = stepOnce(
      system('thinking_tokens', { estimated_tokens: 1234, estimated_tokens_delta: 100 })
    )
    expect(emitted).toEqual([{ _tag: 'TurnStatusChanged', label: 'Thinking, ~1.2k tokens' }])
  })

  it('shows no count below 1000 thinking tokens, so the label does not change per token', () => {
    const emitted = stepOnce(
      system('thinking_tokens', { estimated_tokens: 999, estimated_tokens_delta: 1 })
    )
    expect(emitted).toEqual([{ _tag: 'TurnStatusChanged', label: 'Thinking' }])
  })

  it('keeps a retry label when a requesting status arrives during the wait', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(
      system('api_retry', { attempt: 2, max_retries: 10, retry_delay_ms: 8000, error_status: 529 })
    )
    expect(reducer.step(system('status', { status: 'requesting' }))).toEqual([])
  })

  it('reports progress for a tool running inside a subagent against that tool’s own call', () => {
    const emitted = stepOnce(
      sdkMessage({
        type: 'tool_progress',
        tool_use_id: 'toolu_inner',
        tool_name: 'Grep',
        parent_tool_use_id: 'toolu_task',
        elapsed_time_seconds: 3
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_inner', elapsedSeconds: 3 }
    ])
  })

  it('does not add a notice for an informational line tied to a tool call', () => {
    const emitted = stepOnce(
      system('informational', { content: 'hook output', level: 'notice', tool_use_id: 'toolu_1' })
    )
    expect(emitted).toEqual([])
  })

  it('prefers a task’s own progress summary over the tool count', () => {
    const emitted = stepOnce(
      system('task_progress', {
        task_id: 'task_1',
        tool_use_id: 'toolu_task',
        description: 'Explore',
        usage: { total_tokens: 900, tool_uses: 14, duration_ms: 5000 },
        summary: 'Reading the reducer tests'
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_task', detail: 'Reading the reducer tests' }
    ])
  })
})

describe('makeSessionEventReducer — tool row updates', () => {
  it('reports a running tool call’s elapsed seconds', () => {
    const emitted = stepOnce(
      sdkMessage({
        type: 'tool_progress',
        tool_use_id: 'toolu_1',
        tool_name: 'Bash',
        parent_tool_use_id: null,
        elapsed_time_seconds: 42
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_1', elapsedSeconds: 42 }
    ])
  })

  it('shows why a tool call was auto-denied, preferring the decision reason', () => {
    const emitted = stepOnce(
      system('permission_denied', {
        tool_name: 'Bash',
        tool_use_id: 'toolu_1',
        decision_reason: 'matches a deny rule',
        message: 'Permission denied'
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_1', detail: 'Denied: matches a deny rule' }
    ])
  })

  it('falls back to the denial message when no decision reason is given', () => {
    const emitted = stepOnce(
      system('permission_denied', {
        tool_name: 'Bash',
        tool_use_id: 'toolu_1',
        message: 'Permission denied'
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_1', detail: 'Denied: Permission denied' }
    ])
  })

  it('shows a subagent’s progress on its Task row', () => {
    const emitted = stepOnce(
      system('task_progress', {
        task_id: 'task_1',
        tool_use_id: 'toolu_task',
        description: 'Explore',
        usage: { total_tokens: 900, tool_uses: 14, duration_ms: 5000 },
        last_tool_name: 'Grep'
      })
    )
    expect(emitted).toEqual([
      {
        _tag: 'ToolCallUpdated',
        toolCallId: 'toolu_task',
        detail: 'Explore, 14 tools, last: Grep'
      }
    ])
  })

  it('ignores task progress that has no tool row to attach to', () => {
    const emitted = stepOnce(
      system('task_progress', {
        task_id: 'task_1',
        description: 'Explore',
        usage: { total_tokens: 900, tool_uses: 14, duration_ms: 5000 }
      })
    )
    expect(emitted).toEqual([])
  })

  it('shows a failed task’s summary on its Task row', () => {
    const emitted = stepOnce(
      system('task_notification', {
        task_id: 'task_1',
        tool_use_id: 'toolu_task',
        status: 'failed',
        output_file: 'out.txt',
        summary: 'Agent crashed'
      })
    )
    expect(emitted).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_task', detail: 'Failed: Agent crashed' }
    ])
  })

  it('emits nothing for a task that completed', () => {
    const emitted = stepOnce(
      system('task_notification', {
        task_id: 'task_1',
        tool_use_id: 'toolu_task',
        status: 'completed',
        output_file: 'out.txt',
        summary: 'Done'
      })
    )
    expect(emitted).toEqual([])
  })
})

describe('makeSessionEventReducer — transcript notices', () => {
  it('records a refusal fallback naming both models', () => {
    const emitted = stepOnce(
      system('model_refusal_fallback', {
        trigger: 'refusal',
        direction: 'retry',
        original_model: 'claude-opus-5-5',
        fallback_model: 'claude-sonnet-5-5',
        request_id: null,
        content: ''
      })
    )
    expect(emitted).toEqual([
      {
        _tag: 'SessionNotice',
        text: 'claude-opus-5-5 declined the request; retried on claude-sonnet-5-5'
      }
    ])
  })

  it('records a warning-level informational message', () => {
    const emitted = stepOnce(
      system('informational', { content: 'Stop hook blocked continuation', level: 'warning' })
    )
    expect(emitted).toEqual([{ _tag: 'SessionNotice', text: 'Stop hook blocked continuation' }])
  })

  it('does not show an info-level informational message', () => {
    expect(stepOnce(system('informational', { content: 'status line', level: 'info' }))).toEqual([])
  })

  it('shows local slash command output as an assistant message', () => {
    const emitted = stepOnce(
      system('local_command_output', { content: 'Session cost: $0.42', uuid: 'cost-output' })
    )
    expect(emitted).toEqual([
      {
        _tag: 'AssistantMessageReceived',
        message: { role: 'assistant', content: 'Session cost: $0.42' },
        sourceId: 'cost-output'
      }
    ])
  })

  it('warns once when the account starts approaching a named usage limit', () => {
    const reducer = makeSessionEventReducer(Option.none())
    const warning = sdkMessage({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour' }
    })
    expect(reducer.step(warning)).toEqual([
      { _tag: 'SessionNotice', text: 'Approaching the 5-hour usage limit' }
    ])
    expect(reducer.step(warning)).toEqual([])
  })

  it('warns again after the usage limit status returned to allowed', () => {
    const reducer = makeSessionEventReducer(Option.none())
    const event = (status: string): SDKMessage =>
      sdkMessage({ type: 'rate_limit_event', rate_limit_info: { status } })
    reducer.step(event('allowed_warning'))
    reducer.step(event('allowed'))
    expect(reducer.step(event('allowed_warning'))).toEqual([
      { _tag: 'SessionNotice', text: 'Approaching the usage limit' }
    ])
  })
})

describe('makeSessionEventReducer — failed turn messages', () => {
  const errorResult = (subtype: string, errors: ReadonlyArray<string>): SDKMessage =>
    sdkMessage({ type: 'result', subtype, errors })

  it('names the budget limit when a turn stops on it', () => {
    expect(stepOnce(errorResult('error_max_budget_usd', []))).toEqual([
      { _tag: 'TurnErrored', error: { message: 'Stopped at the budget limit' } }
    ])
  })

  it('names the turn limit when a turn stops on it', () => {
    expect(stepOnce(errorResult('error_max_turns', []))).toEqual([
      { _tag: 'TurnErrored', error: { message: 'Stopped at the turn limit' } }
    ])
  })

  it('appends the reported errors to the failure label', () => {
    expect(stepOnce(errorResult('error_during_execution', ['boom', 'bang']))).toEqual([
      { _tag: 'TurnErrored', error: { message: 'The turn failed: boom; bang' } }
    ])
  })
})

describe('makeSessionEventReducer — ending a turn status', () => {
  const compacting = system('status', { status: 'compacting' })

  it('ends a named turn state before the turn’s next streamed text', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(compacting)
    expect(reducer.step(textDelta(0, 'Hi'))).toEqual([
      { _tag: 'TurnStatusChanged', label: null },
      { _tag: 'AssistantTextDelta', text: 'Hi' }
    ])
  })

  it('ends a named turn state before the turn starts a tool call', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(compacting)
    expect(reducer.step(toolUseStart(0, 'toolu_1', 'Bash'))[0]).toEqual({
      _tag: 'TurnStatusChanged',
      label: null
    })
  })

  it('ends a named turn state before the turn fails', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(compacting)
    const emitted = reducer.step(
      sdkMessage({ type: 'result', subtype: 'error_max_turns', errors: [] })
    )
    expect(emitted[0]).toEqual({ _tag: 'TurnStatusChanged', label: null })
  })

  it('emits nothing extra before streamed text when no state is named', () => {
    expect(stepOnce(textDelta(0, 'Hi'))).toEqual([{ _tag: 'AssistantTextDelta', text: 'Hi' }])
  })

  it('does not repeat an unchanged label', () => {
    const reducer = makeSessionEventReducer(Option.none())
    const thinking = system('thinking_tokens', {
      estimated_tokens: 1210,
      estimated_tokens_delta: 10
    })
    reducer.step(thinking)
    expect(reducer.step(thinking)).toEqual([])
  })

  it('does not report an end for a state that was never named', () => {
    expect(stepOnce(system('status', { status: null }))).toEqual([])
  })
})

describe('makeSessionEventReducer — parked turns', () => {
  const RESETS_AT_SECONDS = 1_700_000_000
  const rejected = (overageStatus?: string): SDKMessage =>
    sdkMessage({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt: RESETS_AT_SECONDS, overageStatus }
    })
  const failedResult = sdkMessage({ type: 'result', subtype: 'error_during_execution', errors: [] })
  const successResult = (isError: boolean): SDKMessage =>
    sdkMessage({ type: 'result', subtype: 'success', is_error: isError })
  const assistantError = (error: string): SDKMessage =>
    ({
      ...assistantMessage([]),
      error
    }) as SDKMessage

  it('parks a failed turn the usage limit refused, with the reset in epoch milliseconds', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    expect(reducer.step(failedResult)).toEqual([
      {
        _tag: 'TurnParked',
        cause: { _tag: 'UsageLimit', resetsAt: RESETS_AT_SECONDS * 1000 }
      }
    ])
  })

  it('rounds a fractional reset to whole milliseconds', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(
      sdkMessage({
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', resetsAt: 1_700_000_000.4 }
      })
    )
    expect(reducer.step(failedResult)).toEqual([
      { _tag: 'TurnParked', cause: { _tag: 'UsageLimit', resetsAt: 1_700_000_000_400 } }
    ])
  })

  it('parks a successful result that reports an error', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    expect(reducer.step(successResult(true)).map((message) => message._tag)).toEqual(['TurnParked'])
  })

  it('completes a successful turn after a rejection instead of parking it', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    expect(reducer.step(successResult(false))).toEqual([{ _tag: 'TurnCompleted' }])
  })

  for (const overageStatus of ['allowed', 'allowed_warning']) {
    it(`fails rather than parks when overage (${overageStatus}) covers the rejected limit`, () => {
      const reducer = makeSessionEventReducer(Option.none())
      reducer.step(rejected(overageStatus))
      expect(reducer.step(failedResult).map((message) => message._tag)).toEqual(['TurnErrored'])
    })
  }

  it('parks when overage is itself rejected', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected('rejected'))
    expect(reducer.step(failedResult).map((message) => message._tag)).toEqual(['TurnParked'])
  })

  it('parks a rate-limit error with no rejected limit event and no reset time', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(assistantError('rate_limit'))
    expect(reducer.step(failedResult)).toEqual([
      { _tag: 'TurnParked', cause: { _tag: 'UsageLimit', resetsAt: null } }
    ])
  })

  it('keeps the reset of the rejected event when the rate-limit error follows it', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    reducer.step(assistantError('rate_limit'))
    expect(reducer.step(failedResult)).toEqual([
      {
        _tag: 'TurnParked',
        cause: { _tag: 'UsageLimit', resetsAt: RESETS_AT_SECONDS * 1000 }
      }
    ])
  })

  it('does not carry an earlier turn’s reset into a later rate-limit error', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    reducer.step(failedResult)
    reducer.step(assistantError('rate_limit'))
    expect(reducer.step(failedResult)).toEqual([
      { _tag: 'TurnParked', cause: { _tag: 'UsageLimit', resetsAt: null } }
    ])
  })

  it('parks a turn refused because Claude Code is signed out', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(assistantError('authentication_failed'))
    expect(reducer.step(failedResult)).toEqual([
      { _tag: 'TurnParked', cause: { _tag: 'SignedOut' } }
    ])
  })

  it('fails the next turn normally once a parked turn has ended', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(rejected())
    reducer.step(failedResult)
    expect(reducer.step(failedResult).map((message) => message._tag)).toEqual(['TurnErrored'])
  })
})

describe('makeSessionEventReducer — turn usage', () => {
  const usage = {
    input_tokens: 12,
    output_tokens: 340,
    cache_read_input_tokens: 5_600,
    cache_creation_input_tokens: 78
  }
  const reported = {
    _tag: 'TurnUsageReported',
    usage: { inputTokens: 12, outputTokens: 340, cacheReadTokens: 5_600, cacheWriteTokens: 78 }
  }

  it('reports the turn usage before a completed turn ends', () => {
    expect(stepOnce(sdkMessage({ type: 'result', subtype: 'success', usage }))).toEqual([
      reported,
      { _tag: 'TurnCompleted' }
    ])
  })

  it('reports the turn usage before a failed turn ends', () => {
    const failed = sdkMessage({ type: 'result', subtype: 'error_max_turns', errors: [], usage })
    expect(stepOnce(failed).map((message) => message._tag)).toEqual([
      'TurnUsageReported',
      'TurnErrored'
    ])
  })

  it('reports the turn usage before a parked turn ends', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(
      sdkMessage({
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', resetsAt: 1_700_000_000 }
      })
    )
    const failed = sdkMessage({
      type: 'result',
      subtype: 'error_during_execution',
      errors: [],
      usage
    })
    expect(reducer.step(failed).map((message) => message._tag)).toEqual([
      'TurnUsageReported',
      'TurnParked'
    ])
  })

  it('reports the turn usage before a refused turn ends', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(
      system('model_refusal_no_fallback', {
        original_model: 'claude-opus-5-5',
        request_id: null,
        content: 'Claude declined this request.'
      })
    )
    expect(
      reducer.step(sdkMessage({ type: 'result', subtype: 'success', usage })).map((m) => m._tag)
    ).toEqual(['TurnUsageReported', 'TurnErrored'])
  })

  it('reports nothing for a turn that used no tokens', () => {
    expect(stepOnce(sdkMessage({ type: 'result', subtype: 'success', usage: NO_USAGE }))).toEqual([
      { _tag: 'TurnCompleted' }
    ])
  })

  it('reports a turn that only read the prompt cache', () => {
    const cacheOnly = { ...NO_USAGE, cache_read_input_tokens: 1 }
    expect(
      stepOnce(sdkMessage({ type: 'result', subtype: 'success', usage: cacheOnly }))[0]
    ).toEqual({
      _tag: 'TurnUsageReported',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1, cacheWriteTokens: 0 }
    })
  })
})

describe('makeSessionEventReducer — subagent messages', () => {
  const AGENT_CALL = 'toolu_agent'

  const fromSubagent = (message: SDKMessage, uuid?: string): SDKMessage =>
    ({
      ...message,
      parent_tool_use_id: AGENT_CALL,
      ...(uuid !== undefined ? { uuid } : {})
    }) as SDKMessage

  const subagentText = (text: string, uuid?: string) =>
    fromSubagent(assistantMessage([{ type: 'text', text, citations: null }]), uuid)

  const subagentThinking = (thinking: string) =>
    fromSubagent(assistantMessage([{ type: 'thinking', thinking, signature: 'sig' }]))

  const subagentToolUse = (id: string, name: string, input: Record<string, unknown>) =>
    fromSubagent(assistantMessage([{ type: 'tool_use', id, name, input }]))

  const subagentToolResult = (id: string, content: string) =>
    fromSubagent(userMessage(toolResult(id, { content })))

  const compacting = system('status', { status: 'compacting' })

  it('turns the probe’s subagent sequence into parented steps in arrival order', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(toolUseStart(0, AGENT_CALL, 'Agent'))
    reducer.step(blockStop(0))

    const emitted = [
      fromSubagent(userMessage([{ type: 'text', text: 'Run echo hi' }])),
      subagentThinking('I should run the command'),
      subagentText('Running the requested command now.'),
      subagentToolUse('toolu_bash', 'Bash', { command: 'echo hi' }),
      subagentToolResult('toolu_bash', 'hi'),
      subagentText('The command ran and printed "hi".')
    ].flatMap((message) => reducer.step(message))

    expect(emitted).toEqual([
      {
        _tag: 'SubagentContentReceived',
        parentToolCallId: AGENT_CALL,
        kind: 'thinking',
        text: 'I should run the command'
      },
      {
        _tag: 'SubagentContentReceived',
        parentToolCallId: AGENT_CALL,
        kind: 'text',
        text: 'Running the requested command now.'
      },
      {
        _tag: 'ToolCallStarted',
        toolCallId: 'toolu_bash',
        toolName: 'Bash',
        parentToolCallId: AGENT_CALL
      },
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_bash', input: { command: 'echo hi' } },
      {
        _tag: 'ToolCallCompleted',
        toolCallId: 'toolu_bash',
        toolName: 'Bash',
        input: { command: 'echo hi' },
        output: 'hi',
        isError: false,
        parentToolCallId: AGENT_CALL
      },
      {
        _tag: 'SubagentContentReceived',
        parentToolCallId: AGENT_CALL,
        kind: 'text',
        text: 'The command ran and printed "hi".'
      }
    ])
  })

  it('does not report subagent text as a main-thread assistant message', () => {
    const emitted = stepOnce(subagentText('Running the requested command now.'))

    expect(emitted.map((message) => message._tag)).not.toContain('AssistantMessageReceived')
  })

  it('emits nothing for the prompt sent to a subagent, even when it carries a uuid', () => {
    const prompt = fromSubagent(
      replayedUserPrompt('Run echo hi', 'ckpt-1111-4111-8111-111111111111')
    )

    expect(stepOnce(prompt)).toEqual([])
  })

  it('anchors a later user turn to the main thread’s last assistant message, not a subagent’s', () => {
    const mainAssistantUuid = '00000000-0000-0000-0000-000000000000'
    const uuid = 'ckpt-2222-4222-8222-222222222222'

    const emitted = run([
      assistantMessage([{ type: 'text', text: 'a reply', citations: null }]),
      subagentText('subagent reply', 'side-3333-4333-8333-333333333333'),
      replayedUserPrompt('second prompt', uuid)
    ])

    expect(emitted).toContainEqual({
      _tag: 'CheckpointAvailable',
      messageUuid: uuid,
      resumeAnchorUuid: mainAssistantUuid
    })
  })

  it('emits nothing for a streamed text delta from a subagent', () => {
    expect(stepOnce(fromSubagent(textDelta(0, 'Hi')))).toEqual([])
  })

  it('keeps a named turn state when a subagent starts a tool call', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(compacting)

    const emitted = reducer.step(subagentToolUse('toolu_bash', 'Bash', {}))

    expect(emitted).not.toContainEqual({ _tag: 'TurnStatusChanged', label: null })
  })

  it('completes a subagent call still pending at the turn end with its parent', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(subagentToolUse('toolu_bash', 'Bash', { command: 'sleep 60' }))

    const emitted = reducer.step(
      sdkMessage({ type: 'result', subtype: 'success', is_error: false })
    )

    expect(emitted).toContainEqual({
      _tag: 'ToolCallCompleted',
      toolCallId: 'toolu_bash',
      toolName: 'Bash',
      input: { command: 'sleep 60' },
      output: '',
      isError: false,
      parentToolCallId: AGENT_CALL
    })
  })

  it('completes a pending subagent call with its parent after the Agent call itself completed', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(toolUseStart(0, AGENT_CALL, 'Agent'))
    reducer.step(blockStop(0))
    reducer.step(subagentToolUse('toolu_bash', 'Bash', { command: 'sleep 60' }))
    reducer.step(userMessage(toolResult(AGENT_CALL, { content: 'interrupted' })))

    const emitted = reducer.step(
      sdkMessage({ type: 'result', subtype: 'success', is_error: false })
    )

    expect(toolCompletions(emitted)).toEqual([
      expect.objectContaining({ toolCallId: 'toolu_bash', parentToolCallId: AGENT_CALL })
    ])
  })
})

describe('makeSessionEventReducer — background subagents', () => {
  const AGENT_CALL = 'toolu_agent'
  const LAUNCHED = 'Async agent launched successfully.'
  const turnEnd = sdkMessage({ type: 'result', subtype: 'success', is_error: false })

  const startAgent = (input: Record<string, unknown>) => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(toolUseStart(0, AGENT_CALL, 'Agent'))
    reducer.step(inputJsonDelta(0, JSON.stringify(input)))
    reducer.step(blockStop(0))
    return reducer
  }

  const agentResult = (status: string, content: UserContent): SDKMessage =>
    ({ ...userMessage(content), tool_use_result: { status } }) as SDKMessage

  const launchInBackground = () => {
    const reducer = startAgent({ description: 'Wait and echo' })
    reducer.step(agentResult('async_launched', toolResult(AGENT_CALL, { content: LAUNCHED })))
    return reducer
  }

  const heartbeat = (toolUseId: string) =>
    sdkMessage({
      type: 'tool_progress',
      tool_use_id: toolUseId,
      tool_name: 'Agent',
      parent_tool_use_id: null,
      elapsed_time_seconds: 30
    })

  it('reports a heartbeat against the background Agent call it names after the turn ended', () => {
    const reducer = launchInBackground()
    reducer.step(turnEnd)

    expect(reducer.step(heartbeat(`${AGENT_CALL}-heartbeat-0`))).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: AGENT_CALL, elapsedSeconds: 30 }
    ])
  })

  it('reports a heartbeat against a foreground Agent call while its turn runs', () => {
    const reducer = startAgent({ description: 'Wait and echo' })

    expect(reducer.step(heartbeat(`${AGENT_CALL}-heartbeat-0`))).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: AGENT_CALL, elapsedSeconds: 30 }
    ])
  })

  it('keeps a heartbeat id whose prefix names no pending Agent call', () => {
    const reducer = makeSessionEventReducer(Option.none())

    expect(reducer.step(heartbeat('toolu_gone-heartbeat-3'))).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_gone-heartbeat-3', elapsedSeconds: 30 }
    ])
  })

  it('keeps a heartbeat id whose prefix names a pending call to another tool', () => {
    const reducer = makeSessionEventReducer(Option.none())
    reducer.step(toolUseStart(0, 'toolu_bash', 'Bash'))
    reducer.step(blockStop(0))

    expect(reducer.step(heartbeat('toolu_bash-heartbeat-0'))).toEqual([
      { _tag: 'ToolCallUpdated', toolCallId: 'toolu_bash-heartbeat-0', elapsedSeconds: 30 }
    ])
  })

  const subagentToolUse = (id: string, name = 'Bash', parentToolCallId = AGENT_CALL) =>
    ({
      ...assistantMessage([{ type: 'tool_use', id, name, input: { command: 'sleep 7' } }]),
      parent_tool_use_id: parentToolCallId
    }) as SDKMessage

  const launchWithNestedStep = () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_nested_agent', 'Agent'))
    reducer.step(subagentToolUse('toolu_nested_bash', 'Bash', 'toolu_nested_agent'))
    return reducer
  }

  const notification = (status: string, summary: string, toolUseId = AGENT_CALL) =>
    system('task_notification', {
      task_id: `task_${toolUseId}`,
      tool_use_id: toolUseId,
      status,
      output_file: 'out.txt',
      summary
    })

  it.each(['async_launched', 'remote_launched'])(
    'keeps the Agent call running past a %s result and the turn’s end',
    (status) => {
      const reducer = startAgent({ description: 'Wait and echo' })

      const emitted = [
        ...reducer.step(agentResult(status, toolResult(AGENT_CALL, { content: LAUNCHED }))),
        ...reducer.step(turnEnd)
      ]

      expect(toolCompletions(emitted)).toEqual([])
    }
  )

  it('keeps a step of the background subagent running past the turn’s end', () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_bash'))

    expect(toolCompletions(reducer.step(turnEnd))).toEqual([])
  })

  it('settles the Agent call with the summary of the notification naming it', () => {
    const reducer = launchInBackground()
    reducer.step(turnEnd)

    expect(
      toolCompletions(reducer.step(notification('completed', 'It printed finished.')))
    ).toEqual([
      {
        _tag: 'ToolCallCompleted',
        toolCallId: AGENT_CALL,
        toolName: 'Agent',
        input: { description: 'Wait and echo' },
        output: 'It printed finished.',
        isError: false
      }
    ])
  })

  it.each(['failed', 'stopped'])(
    'settles it as an error when the notification says %s',
    (status) => {
      const reducer = launchInBackground()

      const [completion] = toolCompletions(reducer.step(notification(status, 'Agent crashed')))

      expect([completion?.output, completion?.isError]).toEqual(['Agent crashed', true])
    }
  )

  it('settles the subagent’s open steps before the Agent call', () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_bash'))

    const settled = toolCompletions(reducer.step(notification('completed', 'Done')))

    expect(settled.map((completion) => completion.toolCallId)).toEqual(['toolu_bash', AGENT_CALL])
  })

  it('settles it only once when a second notification names it', () => {
    const reducer = launchInBackground()
    reducer.step(notification('completed', 'Done'))

    expect(toolCompletions(reducer.step(notification('completed', 'Done again')))).toEqual([])
  })

  it('completes an Agent call whose result reports completed, whatever its input says', () => {
    const reducer = startAgent({ description: 'Inspect the repo', run_in_background: true })

    const emitted = reducer.step(
      agentResult('completed', toolResult(AGENT_CALL, { content: 'Two commits.' }))
    )

    expect(toolCompletions(emitted).map((completion) => completion.output)).toEqual([
      'Two commits.'
    ])
  })

  it('completes every call of a message whose launch status names no single result', () => {
    const reducer = startAgent({ description: 'Wait and echo' })
    reducer.step(toolUseStart(1, 'toolu_second', 'Agent'))
    reducer.step(blockStop(1))

    const emitted = reducer.step(
      agentResult('async_launched', [
        ...toolResult(AGENT_CALL, { content: LAUNCHED }),
        ...toolResult('toolu_second', { content: 'Two commits.' })
      ])
    )

    expect(toolCompletions(emitted).map((completion) => completion.toolCallId)).toEqual([
      AGENT_CALL,
      'toolu_second'
    ])
  })

  it('completes a background Agent call whose launch failed on its tool result', () => {
    const reducer = startAgent({ description: 'Wait and echo' })

    const emitted = reducer.step(
      agentResult(
        'async_launched',
        toolResult(AGENT_CALL, { content: 'Too many agents', isError: true })
      )
    )

    expect(toolCompletions(emitted).map((completion) => completion.isError)).toEqual([true])
  })

  it('keeps a step of a nested subagent running past the turn’s end', () => {
    const reducer = launchWithNestedStep()

    expect(toolCompletions(reducer.step(turnEnd))).toEqual([])
  })

  it('settles a nested subagent’s open step when the background subagent finishes', () => {
    const reducer = launchWithNestedStep()

    const emitted = reducer.step(notification('completed', 'Done'))

    expect(toolCompletions(emitted).map((completion) => completion.toolCallId)).toEqual([
      'toolu_nested_agent',
      'toolu_nested_bash',
      AGENT_CALL
    ])
  })

  const taskStarted = (toolUseId: string, isBackgrounded: boolean) =>
    system('task_started', {
      task_id: `task_${toolUseId}`,
      tool_use_id: toolUseId,
      description: 'Wait and echo',
      is_backgrounded: isBackgrounded
    })

  const nestedResult = (content: string): SDKMessage =>
    ({
      ...userMessage(toolResult('toolu_nested_agent', { content })),
      parent_tool_use_id: AGENT_CALL
    }) as SDKMessage

  const launchNestedInBackground = () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_nested_agent', 'Agent'))
    reducer.step(taskStarted('toolu_nested_agent', true))
    const launched = reducer.step(nestedResult(LAUNCHED))
    reducer.step(subagentToolUse('toolu_nested_bash', 'Bash', 'toolu_nested_agent'))
    return { reducer, launched }
  }

  const nestedNotification = notification('completed', 'It printed looped.', 'toolu_nested_agent')

  it('keeps a nested background Agent call running past its launch result and the turn’s end', () => {
    const { reducer, launched } = launchNestedInBackground()

    expect(toolCompletions([...launched, ...reducer.step(turnEnd)])).toEqual([])
  })

  it('keeps a nested Agent call running when only its result reports a background launch', () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_nested_agent', 'Agent'))

    const emitted = [
      ...reducer.step({
        ...nestedResult(LAUNCHED),
        tool_use_result: { status: 'async_launched' }
      } as SDKMessage),
      ...reducer.step(notification('completed', 'Done'))
    ]

    expect(toolCompletions(emitted).map((completion) => completion.toolCallId)).toEqual([
      AGENT_CALL
    ])
  })

  it('completes a nested foreground Agent call on its tool result', () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_nested_agent', 'Agent'))
    reducer.step(taskStarted('toolu_nested_agent', false))

    const emitted = reducer.step(nestedResult('Two commits.'))

    expect(toolCompletions(emitted).map((completion) => completion.output)).toEqual([
      'Two commits.'
    ])
  })

  it('leaves a nested background subagent running when the subagent that launched it finishes', () => {
    const { reducer } = launchNestedInBackground()

    const emitted = reducer.step(notification('completed', 'Done'))

    expect(toolCompletions(emitted).map((completion) => completion.toolCallId)).toEqual([
      AGENT_CALL
    ])
  })

  it('settles a nested background Agent call with its own notification, after its launcher’s', () => {
    const { reducer } = launchNestedInBackground()
    reducer.step(notification('completed', 'Done'))

    const settled = toolCompletions(reducer.step(nestedNotification))

    expect(
      settled.map((completion) => [
        completion.toolCallId,
        completion.output,
        completion.parentToolCallId
      ])
    ).toEqual([
      ['toolu_nested_bash', '', 'toolu_nested_agent'],
      ['toolu_nested_agent', 'It printed looped.', AGENT_CALL]
    ])
  })

  it('settles every open call, the background subagent’s included, when the stream ends', () => {
    const reducer = launchInBackground()
    reducer.step(subagentToolUse('toolu_bash'))
    reducer.step(turnEnd)

    expect(toolCompletions(reducer.end()).map((completion) => completion.toolCallId)).toEqual([
      AGENT_CALL,
      'toolu_bash'
    ])
  })

  it('settles a call the ended stream left open as an error', () => {
    const reducer = launchInBackground()

    const [completion] = toolCompletions(reducer.end())

    expect(completion?.isError).toBe(true)
  })

  it('settles the background subagent before a conversation reset, not after it', () => {
    const reducer = launchInBackground()

    const tags = reducer
      .step(conversationReset('00000000-0000-4000-8000-000000000002' as UUID))
      .map((message) => message._tag)
    const afterReset = toolCompletions(reducer.step(notification('completed', 'Done')))

    expect([tags, afterReset]).toEqual([['ToolCallCompleted', 'ConversationReset'], []])
  })
})

describe('makeSessionEventReducer — tool input progress', () => {
  const STEP_BYTES = 256
  const inputProgress = (emitted: ReadonlyArray<OutboundMessage>): number[] =>
    emitted.flatMap((message) =>
      message._tag === 'ToolCallUpdated' && message.inputBytes !== undefined
        ? [message.inputBytes]
        : []
    )
  const asciiBytes = (count: number): string => 'a'.repeat(count)

  it('reports nothing while the streamed input stays under one step', () => {
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Write'),
      inputJsonDelta(0, asciiBytes(STEP_BYTES - 1))
    ])

    expect(inputProgress(emitted)).toEqual([])
  })

  it('reports the byte count when the streamed input reaches one step', () => {
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Write'),
      inputJsonDelta(0, asciiBytes(STEP_BYTES - 1)),
      inputJsonDelta(0, asciiBytes(1))
    ])

    expect(emitted.at(-1)).toEqual({
      _tag: 'ToolCallUpdated',
      toolCallId: 'tool-1',
      inputBytes: STEP_BYTES
    })
  })

  it('reports once with the new total when one delta crosses several steps', () => {
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Write'),
      inputJsonDelta(0, asciiBytes(300)),
      inputJsonDelta(0, asciiBytes(600))
    ])

    expect(inputProgress(emitted)).toEqual([300, 900])
  })

  it('counts the UTF-8 bytes of a multi-byte character, not its string length', () => {
    const twoByteCharacter = 'é'
    const emitted = run([
      toolUseStart(0, 'tool-1', 'Write'),
      inputJsonDelta(0, twoByteCharacter.repeat(STEP_BYTES / 2))
    ])

    expect(inputProgress(emitted)).toEqual([STEP_BYTES])
  })

  it('reports nothing for a subagent tool call’s streamed input', () => {
    const subagentStream = (message: SDKMessage): SDKMessage =>
      ({ ...message, parent_tool_use_id: 'toolu_task' }) as SDKMessage
    const emitted = run([
      subagentStream(toolUseStart(0, 'tool-inner', 'Write')),
      subagentStream(inputJsonDelta(0, asciiBytes(STEP_BYTES * 2)))
    ])

    expect(inputProgress(emitted)).toEqual([])
  })

  it('completes a call whose input was still streaming at the turn end as an error', () => {
    const [completion] = toolCompletions(
      run([
        toolUseStart(0, 'tool-1', 'Write'),
        inputJsonDelta(0, '{"file_path":"numbers.txt","content":"1\n2'),
        sdkMessage({ type: 'result', subtype: 'error_during_execution', errors: [] })
      ])
    )

    expect(completion).toMatchObject({
      toolCallId: 'tool-1',
      isError: true,
      output: "The turn ended before this call's input finished streaming."
    })
  })

  it('does not complete a cut-off call again when a later turn stops a block at its index', () => {
    const result = sdkMessage({ type: 'result', subtype: 'error_during_execution', errors: [] })
    const laterTurn = toolCompletions(
      run([
        toolUseStart(0, 'tool-1', 'Write'),
        inputJsonDelta(0, '{"file'),
        result,
        blockStop(0),
        result
      ])
    ).slice(1)

    expect(laterTurn).toEqual([])
  })

  it('completes a call whose input finished but got no result without an error', () => {
    const [completion] = toolCompletions(
      run([
        toolUseStart(0, 'tool-1', 'Bash'),
        inputJsonDelta(0, '{"command":"ls"}'),
        blockStop(0),
        sdkMessage({ type: 'result', subtype: 'error_during_execution', errors: [] })
      ])
    )

    expect(completion?.isError).toBe(false)
  })
})
