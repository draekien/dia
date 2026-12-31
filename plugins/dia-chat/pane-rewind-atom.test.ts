import { Crashed, Errored, Idle, PaneError } from '@dia-plugin/dia-agent-adapters/session'
import {
  PaneAttentionChanged,
  PaneRewindFailed,
  PaneRewoundToCheckpoint
} from '@dia-plugin/dia-run-events/events'
import { AtomRegistry } from 'effect/reactivity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { paneRewindAtom, workspaceUiAtom } from './pane-chat-atoms'
import type { RewindProgress } from './pane-rewind'
import { installFakeRunChat, provideEmptyWorkspace } from './run-chat.fake'

const PANE = '00000000-0000-4000-8000-00000000000c'
const TARGET = { checkpointUuid: 'cp-2', resumeAnchorUuid: 'anchor-a1' }
const REWIND_OUTCOME_TIMEOUT_MS = 45_000

const crashed = (paneId: string) =>
  PaneAttentionChanged.make({
    paneId,
    attention: Crashed.make({ error: PaneError.make({ message: 'pane process exited' }) })
  })

describe('paneRewindAtom', () => {
  let registry: AtomRegistry.AtomRegistry
  let unmount: () => void
  let dia: ReturnType<typeof installFakeRunChat>
  let sequence: number
  const progress = (): RewindProgress => registry.get(paneRewindAtom(PANE))
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const start = async (): Promise<void> => {
    registry.set(paneRewindAtom(PANE), { type: 'start', target: TARGET })
    await settle()
  }
  const push = async (event: Parameters<typeof dia.commit>[2]): Promise<void> => {
    dia.commit(PANE, ++sequence, event)
    await settle()
  }
  const rewinds = () => dia.commands.filter(([, tag]) => tag === 'RewindToCheckpoint')

  beforeEach(() => {
    vi.useFakeTimers()
    dia = installFakeRunChat()
    sequence = 0
    registry = AtomRegistry.make()
    provideEmptyWorkspace(registry, workspaceUiAtom)
    unmount = registry.mount(paneRewindAtom(PANE))
  })

  afterEach(() => {
    unmount()
    registry.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('starts idle', () => {
    expect(progress()).toEqual({ status: 'idle' })
  })

  it('sends the rewind and shows it running when started', async () => {
    await start()

    expect(rewinds()).toEqual([
      [
        'dia-runs',
        'RewindToCheckpoint',
        { runId: PANE, messageUuid: 'cp-2', resumeAnchorUuid: 'anchor-a1' }
      ]
    ])
    expect(progress()).toEqual({ status: 'rewinding', checkpointUuid: 'cp-2' })
  })

  it('sends no second rewind while one runs', async () => {
    await start()
    registry.set(paneRewindAtom(PANE), { type: 'start', target: { checkpointUuid: 'cp-3' } })
    await settle()

    expect(rewinds()).toHaveLength(1)
    expect(progress()).toEqual({ status: 'rewinding', checkpointUuid: 'cp-2' })
  })

  it('shows the failure the pane reports for the running rewind', async () => {
    await start()

    await push(
      PaneRewindFailed.make({
        paneId: PANE,
        messageUuid: 'cp-2',
        cause: 'FilesNotRewound',
        detail: 'No file checkpoint found for this message.'
      })
    )

    expect(progress()).toEqual({
      status: 'failed',
      checkpointUuid: 'cp-2',
      message: 'Rewind failed: No file checkpoint found for this message.'
    })
  })

  it('ignores a failure for another checkpoint', async () => {
    await start()

    await push(PaneRewindFailed.make({ paneId: PANE, messageUuid: 'cp-9', cause: 'Interrupted' }))

    expect(progress()).toEqual({ status: 'rewinding', checkpointUuid: 'cp-2' })
  })

  it('returns to idle when the rewind completes', async () => {
    await start()

    await push(PaneRewoundToCheckpoint.make({ paneId: PANE, messageUuid: 'cp-2' }))

    expect(progress()).toEqual({ status: 'idle' })
  })

  it('dismisses a failure', async () => {
    await start()
    await push(PaneRewindFailed.make({ paneId: PANE, messageUuid: 'cp-2', cause: 'Interrupted' }))

    registry.set(paneRewindAtom(PANE), { type: 'dismiss' })

    expect(progress()).toEqual({ status: 'idle' })
  })

  it('starts again from a failure', async () => {
    await start()
    await push(PaneRewindFailed.make({ paneId: PANE, messageUuid: 'cp-2', cause: 'Interrupted' }))

    await start()

    expect(rewinds()).toHaveLength(2)
    expect(progress()).toEqual({ status: 'rewinding', checkpointUuid: 'cp-2' })
  })

  it('fails a rewind that gets no outcome within 45 seconds', async () => {
    await start()

    vi.advanceTimersByTime(REWIND_OUTCOME_TIMEOUT_MS - 1)
    expect(progress().status).toBe('rewinding')
    vi.advanceTimersByTime(1)

    expect(progress()).toEqual({
      status: 'failed',
      checkpointUuid: 'cp-2',
      message: 'Rewind failed: the agent did not respond.'
    })
  })

  it('does not time out a rewind that already completed', async () => {
    await start()
    await push(PaneRewoundToCheckpoint.make({ paneId: PANE, messageUuid: 'cp-2' }))

    vi.advanceTimersByTime(REWIND_OUTCOME_TIMEOUT_MS)

    expect(progress()).toEqual({ status: 'idle' })
  })

  it('clears a timed-out failure when the rewind completes late', async () => {
    await start()
    vi.advanceTimersByTime(REWIND_OUTCOME_TIMEOUT_MS)

    await push(PaneRewoundToCheckpoint.make({ paneId: PANE, messageUuid: 'cp-2' }))

    expect(progress()).toEqual({ status: 'idle' })
  })

  it('replaces a timed-out failure with the failure the pane reports late', async () => {
    await start()
    vi.advanceTimersByTime(REWIND_OUTCOME_TIMEOUT_MS)

    await push(
      PaneRewindFailed.make({ paneId: PANE, messageUuid: 'cp-2', cause: 'ConversationNotBranched' })
    )

    expect(progress()).toEqual({
      status: 'failed',
      checkpointUuid: 'cp-2',
      message: 'Rewind failed: files were restored, but the conversation could not be branched.'
    })
  })

  it.each([
    ['crashes', () => push(crashed(PANE))],
    [
      'errors',
      () =>
        push(
          PaneAttentionChanged.make({
            paneId: PANE,
            attention: Errored.make({ error: PaneError.make({ message: 'turn failed' }) })
          })
        )
    ],
    [
      'is read from a new snapshot',
      async () => {
        dia.snapshot(PANE)
        await settle()
      }
    ],
    [
      'is read again after dia-run-events reloads',
      async () => {
        dia.stopServing(PANE)
        await settle()
        dia.startServing()
        await settle()
      }
    ]
  ])('stops showing a running rewind when the pane %s', async (_event, happen) => {
    await start()

    await happen()

    expect(progress()).toEqual({ status: 'idle' })
  })

  it('keeps a running rewind when the pane goes idle', async () => {
    await start()

    await push(PaneAttentionChanged.make({ paneId: PANE, attention: Idle.make({}) }))

    expect(progress()).toEqual({ status: 'rewinding', checkpointUuid: 'cp-2' })
  })
})
