import { RunChatSnapshot, RunEventCommitted } from '@dia-plugin/dia-run-events/calls'
import {
  emptyPaneChatState,
  isPaneStreamEvent,
  type PaneChatState,
  reducePaneChat
} from '@dia-plugin/dia-run-events/chat'
import { paneEventOf, type StoredEvent } from '@dia-plugin/dia-run-events/events'
import type { WorkspaceUi } from '@dia-plugin/dia-workspace/ui'
import { EMPTY_WORKSPACE } from '@dia-plugin/dia-workspace/workspace'
import type { DiaApi } from '@shared/ipc/contract'
import { Option, Schema } from 'effect'
import type { Atom, AtomRegistry } from 'effect/reactivity'
import { vi } from 'vitest'
import { fakeWorkspaceUi } from '../dia-workspace/ui.fake'

type Plugins = DiaApi['plugins']

interface Follower {
  readonly runId: string
  readonly onValue: (value: unknown) => void
  readonly onEnd: Parameters<Plugins['subscribe']>[4]
}

interface RunLog {
  state: PaneChatState
  seq: number
}

const encodeSnapshot = Schema.encodeSync(Schema.toCodecJson(RunChatSnapshot))
const encodeCommitted = Schema.encodeSync(Schema.toCodecJson(RunEventCommitted))

const folded = (runId: string, state: PaneChatState, stored: StoredEvent): PaneChatState => {
  const event = paneEventOf(runId, stored)
  return isPaneStreamEvent(event) ? reducePaneChat(state, event) : state
}

/**
 * Gives `paneChatAtom` of `registry` a loaded workspace with no project, through `atom`, the
 * `workspaceUiAtom` of the module under test.
 */
export const provideEmptyWorkspace = (
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Writable<Option.Option<WorkspaceUi>>
): void => {
  registry.set(atom, Option.some(fakeWorkspaceUi({ workspace: () => EMPTY_WORKSPACE })))
}

/**
 * Stubs `window.dia` with a `dia-run-events` that keeps one log per run and serves `FollowRunChat`
 * from it, and a `dia-runs` that records the commands it receives. A follower gets the run's
 * snapshot as soon as it subscribes, unless `holdSnapshots` is set; then send it with `snapshot`.
 */
export const installFakeRunChat = ({ holdSnapshots = false } = {}) => {
  const followers = new Set<Follower>()
  const logs = new Map<string, RunLog>()
  const commands: Array<[string, string, unknown]> = []
  const subscriptions: Array<[string, string, unknown]> = []

  const logOf = (runId: string): RunLog => {
    const log = logs.get(runId) ?? { state: emptyPaneChatState, seq: 0 }
    logs.set(runId, log)
    return log
  }
  const following = (runId: string): ReadonlyArray<Follower> =>
    [...followers].filter((follower) => follower.runId === runId)

  const snapshot = (runId: string, state = logOf(runId).state, seq = logOf(runId).seq): void => {
    logs.set(runId, { state, seq })
    const update = encodeSnapshot(RunChatSnapshot.make({ snapshot: { state, seq } }))
    for (const follower of following(runId)) follower.onValue(update)
  }

  const commit = (runId: string, sequence: number, event: StoredEvent): void => {
    const log = logOf(runId)
    if (sequence > log.seq)
      logs.set(runId, { state: folded(runId, log.state, event), seq: sequence })
    const update = encodeCommitted(RunEventCommitted.make({ sequence, event }))
    for (const follower of following(runId)) follower.onValue(update)
  }

  const stopServing = (runId: string): void => {
    for (const follower of following(runId)) {
      followers.delete(follower)
      follower.onEnd({
        _tag: 'PluginSubscriptionFailure',
        error: {
          _tag: 'PluginNotServing',
          plugin: 'dia-run-events',
          tag: 'FollowRunChat',
          message: 'reloading'
        }
      })
    }
  }

  const statusListeners = new Set<(event: { readonly name: string }) => void>()
  const startServing = (): void => {
    for (const listener of statusListeners) listener({ name: 'dia-run-events' })
  }

  const subscribe: Plugins['subscribe'] = (plugin, tag, payload, onValue, onEnd) => {
    subscriptions.push([plugin, tag, payload])
    const follower = { runId: (payload as { runId: string }).runId, onValue, onEnd }
    followers.add(follower)
    if (!holdSnapshots) {
      const { state, seq } = logOf(follower.runId)
      onValue(encodeSnapshot(RunChatSnapshot.make({ snapshot: { state, seq } })))
    }
    return () => void followers.delete(follower)
  }

  vi.stubGlobal('window', {
    dia: {
      plugins: {
        subscribe,
        onStatusChanged: (listener: (event: { readonly name: string }) => void) => {
          statusListeners.add(listener)
          return () => statusListeners.delete(listener)
        },
        callWhenServed: (plugin: string, tag: string, payload: unknown) => {
          commands.push([plugin, tag, payload])
          return Promise.resolve({ _tag: 'Success', value: null })
        }
      }
    }
  })

  return {
    commands,
    subscriptions,
    followerCount: (runId: string) => following(runId).length,
    snapshot,
    commit,
    stopServing,
    startServing
  }
}
