import * as PaneChat from '@dia-plugin/dia-run-events/chat'
import { describe, expect, it } from 'vitest'
import { replyOf } from './turns'

const message = (
  id: string,
  role: PaneChat.PaneMessage['role'],
  text?: string
): PaneChat.PaneMessage => ({
  id,
  role,
  parts: text === undefined ? [] : [{ type: 'text', content: text }]
})

const stateOf = (messages: ReadonlyArray<PaneChat.PaneMessage>): PaneChat.PaneChatState => ({
  ...PaneChat.emptyPaneChatState,
  messages
})

describe('replyOf', () => {
  it('joins a reply that a plugin item split into two assistant messages', () => {
    const state = stateOf([
      message('u1', 'user', 'go'),
      message('a1', 'assistant', 'before'),
      message('batch-1', 'plugin'),
      message('a2', 'assistant', 'after')
    ])

    expect(replyOf(state)).toBe('before\n\nafter')
  })

  it('leaves out the previous turn’s reply', () => {
    const state = stateOf([
      message('u1', 'user', 'first'),
      message('a1', 'assistant', 'old'),
      message('u2', 'user', 'second'),
      message('a2', 'assistant', 'new')
    ])

    expect(replyOf(state)).toBe('new')
  })
})
