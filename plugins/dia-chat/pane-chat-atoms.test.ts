import {
  AgentEvents,
  AwaitingPermission,
  PermissionRequest
} from '@dia-plugin/dia-agent-adapters/session'
import type { AgentAdaptersUi } from '@dia-plugin/dia-agent-adapters/ui'
import {
  type PaneChatSnapshot,
  type PaneChatState,
  paneChatStateFromItems
} from '@dia-plugin/dia-run-events/chat'
import { PaneAttentionChanged, PaneModelChanged } from '@dia-plugin/dia-run-events/events'
import type { WorkspaceUi } from '@dia-plugin/dia-workspace/ui'
import { EMPTY_WORKSPACE, type Workspace } from '@dia-plugin/dia-workspace/workspace'
import { Option } from 'effect'
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentAdaptersUiAtom, paneChatAtom, workspaceUiAtom } from './pane-chat-atoms'
import { installFakeRunChat, provideEmptyWorkspace } from './run-chat.fake'

const { MessageItem, MessageUpdated } = AgentEvents

const PANE = '00000000-0000-4000-8000-00000000000a'

const snapshotOf = (seq: number, ...userTexts: ReadonlyArray<string>): PaneChatSnapshot => ({
  state: paneChatStateFromItems(
    userTexts.map((content, position) =>
      MessageItem.make({
        itemId: `user-${position}`,
        position,
        streaming: false,
        message: { role: 'user', content }
      })
    )
  ),
  seq
})

const reply = (text: string) =>
  MessageUpdated.make({
    itemId: `reply-${text}`,
    message: { role: 'assistant', content: text },
    streaming: false
  })

const permissionAsked = PaneAttentionChanged.make({
  paneId: PANE,
  attention: AwaitingPermission.make({
    request: PermissionRequest.make({ requestId: 'request-1', toolName: 'Bash', input: {} })
  })
})

const stateIn = (
  registry: AtomRegistry.AtomRegistry,
  atom: ReturnType<typeof paneChatAtom>
): PaneChatState | undefined => {
  const result = registry.get(atom)
  return AsyncResult.isSuccess(result) ? result.value : undefined
}

const textsOf = (state: PaneChatState | undefined): ReadonlyArray<string> | undefined =>
  state?.messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.type === 'text' ? [part.content] : []))
  )

const messageTexts = (
  registry: AtomRegistry.AtomRegistry,
  paneId: string
): ReadonlyArray<string> | undefined => textsOf(stateIn(registry, paneChatAtom(paneId)))

describe('paneChatAtom', () => {
  let registry: AtomRegistry.AtomRegistry
  let unmount: () => void

  beforeEach(() => {
    registry = AtomRegistry.make()
  })

  afterEach(() => {
    unmount()
    registry.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const mounted = async (dia: ReturnType<typeof installFakeRunChat>) => {
    provideEmptyWorkspace(registry, workspaceUiAtom)
    unmount = registry.mount(paneChatAtom(PANE))
    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(1))
  }

  const shows = (texts: ReadonlyArray<string>) =>
    vi.waitFor(() => expect(messageTexts(registry, PANE)).toEqual(texts))

  it('stays pending until the Host snapshot arrives, then shows it', async () => {
    const dia = installFakeRunChat({ holdSnapshots: true })
    await mounted(dia)
    expect(messageTexts(registry, PANE)).toBeUndefined()

    const { state, seq } = snapshotOf(4, 'hello')
    dia.snapshot(PANE, state, seq)

    await shows(['hello'])
    expect(dia.subscriptions).toEqual([['dia-run-events', 'FollowRunChat', { runId: PANE }]])
  })

  it('folds an event numbered above the snapshot onto it', async () => {
    const dia = installFakeRunChat({ holdSnapshots: true })
    await mounted(dia)
    const { state, seq } = snapshotOf(4, 'hello')
    dia.snapshot(PANE, state, seq)

    dia.commit(PANE, 5, reply('hi'))

    await shows(['hello', 'hi'])
  })

  it('does not fold an event at or below the snapshot sequence', async () => {
    const dia = installFakeRunChat({ holdSnapshots: true })
    await mounted(dia)
    const { state, seq } = snapshotOf(4, 'hello')
    dia.snapshot(PANE, state, seq)

    dia.commit(PANE, 3, reply('older'))
    dia.commit(PANE, 4, reply('covered '))
    dia.commit(PANE, 5, reply('after'))

    await shows(['hello', 'after'])
  })

  it('drops a repeated event it has already folded', async () => {
    const dia = installFakeRunChat()
    await mounted(dia)
    dia.commit(PANE, 1, reply('once'))
    await shows(['once'])

    dia.commit(PANE, 1, reply('replayed again'))
    dia.commit(PANE, 2, reply('next'))

    await shows(['once', 'next'])
  })

  it('replaces its state with the new snapshot when the subscription starts again', async () => {
    const dia = installFakeRunChat({ holdSnapshots: true })
    await mounted(dia)
    const before = snapshotOf(3, 'before')
    dia.snapshot(PANE, before.state, before.seq)
    await shows(['before'])

    const after = snapshotOf(9, 'before', 'missed while disconnected')
    dia.snapshot(PANE, after.state, after.seq)
    dia.commit(PANE, 9, reply('covered '))
    dia.commit(PANE, 10, reply('live'))

    await shows(['before', 'missed while disconnected', 'live'])
  })

  it('subscribes again after dia-run-events stops and starts serving', async () => {
    const dia = installFakeRunChat()
    await mounted(dia)
    dia.commit(PANE, 1, reply('before'))
    await shows(['before'])

    dia.stopServing(PANE)
    dia.commit(PANE, 2, reply('while away'))
    await vi.waitFor(() => {
      dia.startServing()
      expect(dia.followerCount(PANE)).toBe(1)
    })

    await shows(['before', 'while away'])
  })

  it('keeps one subscription however many readers the pane has', async () => {
    const dia = installFakeRunChat()
    await mounted(dia)
    const releaseSecond = registry.mount(paneChatAtom(PANE))
    dia.commit(PANE, 1, reply('once'))
    await shows(['once'])

    expect(dia.subscriptions).toHaveLength(1)
    releaseSecond()
  })

  it('names the model of a switch from the adapter state', async () => {
    const dia = installFakeRunChat()
    const models = Atom.make({
      _tag: 'Ready' as const,
      models: [{ value: 'sonnet', displayName: 'Sonnet' }],
      fetchedAt: '2026-10-25T15:00:00.000Z',
      refreshing: false
    })
    registry.set(
      agentAdaptersUiAtom,
      Option.some({ models: () => models } as unknown as AgentAdaptersUi)
    )
    await mounted(dia)

    dia.commit(PANE, 1, PaneModelChanged.make({ paneId: PANE, model: 'sonnet' }))

    await vi.waitFor(() =>
      expect(stateIn(registry, paneChatAtom(PANE))?.messages.at(-1)).toMatchObject({
        parts: [{ content: expect.stringContaining('Sonnet') }]
      })
    )
  })

  it('follows the run only once the first workspace is there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const dia = installFakeRunChat()
    const workspace = Atom.make<Workspace | undefined>(undefined)
    registry.set(workspaceUiAtom, Option.some({ workspace } as unknown as WorkspaceUi))
    unmount = registry.mount(paneChatAtom(PANE))
    await vi.advanceTimersByTimeAsync(20)
    expect(dia.subscriptions).toEqual([])

    registry.set(workspace, EMPTY_WORKSPACE)

    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(1))
  })

  it('stops following once the atom is released', async () => {
    const dia = installFakeRunChat()
    await mounted(dia)

    unmount()
    unmount = () => undefined
    registry.dispose()

    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(0))
  })
})

describe('reloading dia-chat during a turn', () => {
  let registry: AtomRegistry.AtomRegistry

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    registry = AtomRegistry.make()
  })

  afterEach(() => {
    registry.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const loadChat = async () => {
    vi.resetModules()
    const chat = await import('./pane-chat-atoms')
    provideEmptyWorkspace(registry, chat.workspaceUiAtom)
    const atom = chat.paneChatAtom(PANE)
    return { atom, unload: registry.mount(atom) }
  }

  it('shows the same transcript and pending request, and each event committed while away once', async () => {
    const dia = installFakeRunChat()
    const first = await loadChat()
    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(1))
    dia.commit(PANE, 1, reply('working'))
    dia.commit(PANE, 2, permissionAsked)
    await vi.waitFor(() =>
      expect(stateIn(registry, first.atom)?.attention._tag).toBe('AwaitingPermission')
    )
    const shown = stateIn(registry, first.atom)

    first.unload()
    await vi.advanceTimersByTimeAsync(31_000)
    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(0))
    const second = await loadChat()
    await vi.waitFor(() => expect(stateIn(registry, second.atom)).toBeDefined())

    expect(textsOf(stateIn(registry, second.atom))).toEqual(textsOf(shown))
    expect(stateIn(registry, second.atom)?.attention).toEqual(shown?.attention)
    second.unload()
    await vi.advanceTimersByTimeAsync(31_000)
    dia.commit(PANE, 3, reply('committed while away'))

    const third = await loadChat()
    await vi.waitFor(() => expect(dia.followerCount(PANE)).toBe(1))
    dia.commit(PANE, 3, reply('committed while away'))
    dia.commit(PANE, 4, reply('after'))

    await vi.waitFor(() =>
      expect(textsOf(stateIn(registry, third.atom))).toEqual([
        'working',
        'committed while away',
        'after'
      ])
    )
    third.unload()
  })
})
