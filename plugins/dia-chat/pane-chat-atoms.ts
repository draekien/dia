import { findModelOption, followHost } from '@dia/renderer-plugin'
import { LEGACY_ADAPTER_ID } from '@dia-plugin/dia-agent-adapters/models'
import type { Attachment, SendMode } from '@dia-plugin/dia-agent-adapters/session'
import type { AgentAdaptersUi } from '@dia-plugin/dia-agent-adapters/ui'
import { FollowRunChat } from '@dia-plugin/dia-run-events/calls'
import {
  isPaneStreamEvent,
  type PaneChatState,
  type PaneStreamEvent,
  reducePaneChat
} from '@dia-plugin/dia-run-events/chat'
import {
  type PaneRewindFailed,
  type PaneRewoundToCheckpoint,
  paneEventOf,
  type StoredEvent
} from '@dia-plugin/dia-run-events/events'
import {
  EditQueuedMessage,
  InterruptRun,
  RemoveQueuedMessage,
  RewindToCheckpoint,
  SendMessage,
  SendQueuedMessageNow
} from '@dia-plugin/dia-runs/calls'
import type { WorkspaceUi } from '@dia-plugin/dia-workspace/ui'
import { tabOf } from '@dia-plugin/dia-workspace/workspace'
import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Option,
  Predicate,
  Result,
  Stream,
  SubscriptionRef
} from 'effect'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { type RewindCommand, type RewindProgress, rewindFailureMessage } from './pane-rewind'
import { runCommand } from './run-command'

const IDLE_TTL = Duration.seconds(30)

/**
 * The adapter state the `dia-agent-adapters` renderer entry provides, or none while it provides
 * none. `dia-chat`'s renderer entry sets it; {@link paneChatAtom} reads model names through it.
 */
export const agentAdaptersUiAtom = Atom.make(Option.none<AgentAdaptersUi>()).pipe(Atom.keepAlive)

/**
 * The workspace the `dia-workspace` renderer entry provides, or none while it provides none.
 * `dia-chat`'s renderer entry sets it; {@link paneChatAtom} waits for its first workspace before
 * it follows a run.
 */
export const workspaceUiAtom = Atom.make(Option.none<WorkspaceUi>()).pipe(Atom.keepAlive)

const modelCatalogAtom = Atom.family((adapter: string) =>
  Atom.make((get) => {
    const ui = get(agentAdaptersUiAtom)
    return Option.isSome(ui) ? get(ui.value.models(adapter)) : undefined
  })
)

type RewindSignal = PaneRewoundToCheckpoint | PaneRewindFailed | 'abandoned'

const rewindListenersAtom = Atom.family((_paneId: string) =>
  Atom.make(() => new Set<(signal: RewindSignal) => void>()).pipe(Atom.keepAlive)
)

const rewindSignalOf = (event: StoredEvent): RewindSignal | undefined => {
  if (event._tag === 'PaneRewoundToCheckpoint' || event._tag === 'PaneRewindFailed') return event
  if (event._tag !== 'PaneAttentionChanged') return undefined
  const { _tag } = event.attention
  return _tag === 'Crashed' || _tag === 'Errored' ? 'abandoned' : undefined
}

const shownWorkspaceAtom = Atom.make((get) => {
  const ui = get(workspaceUiAtom)
  return Option.isSome(ui) ? get(ui.value.workspace) : undefined
})

const adapterOfPane = (registry: AtomRegistry.AtomRegistry, paneId: string) =>
  Effect.gen(function* () {
    const loaded = yield* AtomRegistry.toStream(registry, shownWorkspaceAtom).pipe(
      Stream.filter(Predicate.isNotUndefined),
      Stream.runHead
    )
    const found = tabOf(Option.getOrThrow(loaded), paneId)
    if (Result.isFailure(found)) {
      yield* Effect.logWarning('No tab for the pane; reading models of the legacy adapter', {
        paneId
      })
      return LEGACY_ADAPTER_ID
    }
    return found.success.tab.config.backend
  })

/**
 * Per-pane conversation-state atom, keyed by `paneId`. Reading it yields an `AsyncResult` of
 * {@link PaneChatState}: pending until `dia-run-events` sends the run's snapshot, then success.
 * The state then follows every event of the run, and is replaced by a fresh snapshot each time the
 * subscription starts again, after a lost connection or a reload of `dia-run-events`.
 *
 * The atom lives in the process-global atom registry, outside the React tree, so a component
 * remount re-attaches to the same atom and its one subscription. It is disposed 30 seconds after
 * its last reader leaves; the next read starts again from the snapshot, which holds the run's
 * full state.
 */
export const paneChatAtom = Atom.family((paneId: string) =>
  Atom.subscriptionRef((get) => {
    const registry = get.registry
    const rewindListeners = get.once(rewindListenersAtom(paneId))
    return Effect.gen(function* () {
      const catalog = modelCatalogAtom(yield* adapterOfPane(registry, paneId))
      yield* Effect.acquireRelease(
        Effect.sync(() => registry.mount(catalog)),
        (release) => Effect.sync(release)
      )
      const started = yield* Deferred.make<SubscriptionRef.SubscriptionRef<PaneChatState>>()
      let current: SubscriptionRef.SubscriptionRef<PaneChatState> | undefined
      let floor = 0
      const notifyRewind = (signal: RewindSignal): void => {
        for (const listener of rewindListeners) listener(signal)
      }
      const withDisplayName = (event: PaneStreamEvent): PaneStreamEvent =>
        event._tag === 'PaneModelChanged'
          ? {
              ...event,
              displayName: findModelOption(registry.get(catalog), event.model)?.displayName
            }
          : event
      const replace = (state: PaneChatState, seq: number) =>
        Effect.gen(function* () {
          floor = seq
          yield* Effect.logDebug('Applied the pane chat snapshot', { paneId, seq })
          if (current === undefined) {
            current = yield* SubscriptionRef.make(state)
            yield* Deferred.succeed(started, current)
            return
          }
          yield* SubscriptionRef.set(current, state)
          notifyRewind('abandoned')
        })
      const fold = (sequence: number, stored: StoredEvent) =>
        Effect.gen(function* () {
          if (current === undefined || sequence <= floor) return
          floor = sequence
          const signal = rewindSignalOf(stored)
          if (signal !== undefined) notifyRewind(signal)
          const event = paneEventOf(paneId, stored)
          if (!isPaneStreamEvent(event)) return
          const named = withDisplayName(event)
          const now = yield* Clock.currentTimeMillis
          yield* SubscriptionRef.update(current, (state) => reducePaneChat(state, named, now))
        })
      yield* followHost('dia-run-events', FollowRunChat, { runId: paneId }).pipe(
        Stream.filter(Option.isSome),
        Stream.runForEach(({ value }) =>
          value._tag === 'RunChatSnapshot'
            ? replace(value.snapshot.state, value.snapshot.seq)
            : fold(value.sequence, value.event)
        ),
        Effect.catchCause((cause) =>
          Effect.logError('Stopped following the pane chat', { paneId, cause })
        ),
        Effect.forkScoped
      )
      yield* Effect.addFinalizer(() =>
        Effect.logDebug('Pane chat subscription released', { paneId })
      )
      return yield* Deferred.await(started)
    })
  }).pipe(Atom.setIdleTTL(IDLE_TTL))
)

/** A user prompt and the {@link SendMode} to deliver it in. */
export interface SendRequest {
  readonly text: string
  readonly mode: SendMode
  readonly attachments?: ReadonlyArray<Attachment>
}

/**
 * Per-pane send action, keyed by `paneId`. Set it with a {@link SendRequest} to
 * send the prompt to `dia-runs`. The
 * user turn appears in {@link paneChatAtom} when the pane reports it sent, or in
 * the pane's queue when it waits for the running turn. Bind with
 * `useAtomSet(paneSendAtom(paneId))`.
 */
export const paneSendAtom = Atom.family((paneId: string) =>
  Atom.writable(
    (): null => null,
    (_ctx, request: SendRequest) => {
      const { text, mode, attachments } = request
      runCommand(SendMessage, {
        runId: paneId,
        text,
        mode,
        ...(attachments !== undefined && attachments.length > 0 ? { attachments } : {})
      })
    }
  )
)

/** A queued message's id, its replacement text, and the attachments it keeps when given. */
export interface QueuedMessageEdit {
  readonly messageId: string
  readonly text: string
  readonly attachments?: ReadonlyArray<Attachment>
}

/**
 * Per-pane action that replaces the text of a queued message, keyed by
 * `paneId`. The new queue arrives back through {@link paneChatAtom}. Bind with
 * `useAtomSet(paneEditQueuedAtom(paneId))`.
 */
export const paneEditQueuedAtom = Atom.family((paneId: string) =>
  Atom.writable(
    (): null => null,
    (_ctx, edit: QueuedMessageEdit) => {
      const { messageId, text, attachments } = edit
      runCommand(EditQueuedMessage, {
        runId: paneId,
        messageId,
        text,
        ...(attachments !== undefined ? { attachments } : {})
      })
    }
  )
)

/**
 * Per-pane action that removes a queued message by id, keyed by `paneId`. The
 * new queue arrives back through {@link paneChatAtom}. Bind with
 * `useAtomSet(paneRemoveQueuedAtom(paneId))`.
 */
export const paneRemoveQueuedAtom = Atom.family((paneId: string) =>
  Atom.writable(
    (): null => null,
    (_ctx, messageId: string) => {
      runCommand(RemoveQueuedMessage, { runId: paneId, messageId })
    }
  )
)

/**
 * Per-pane action that sends a queued message now instead of after the running turn, keyed by
 * `paneId`. During a turn it steers the turn with that message; the rest of the queue keeps
 * waiting. The new queue arrives back through {@link paneChatAtom}. Bind with
 * `useAtomSet(paneSendQueuedNowAtom(paneId))` and set it to the message id.
 */
export const paneSendQueuedNowAtom = Atom.family((paneId: string) =>
  Atom.writable(
    (): null => null,
    (_ctx, messageId: string) => {
      runCommand(SendQueuedMessageNow, { runId: paneId, messageId })
    }
  )
)

/**
 * Per-pane stop action, keyed by `paneId`. Set it (with no argument) to abort
 * the pane's in-flight turn: it sends `InterruptRun` to `dia-runs`, which
 * supersedes any pending prompt, cancels generation in the pane process and
 * holds the pane's queued messages until the next send. The turn end and the
 * held queue arrive back through {@link paneChatAtom}, so this
 * performs no optimistic state change. Bind with
 * `useAtomSet(paneInterruptAtom(paneId))`.
 */
export const paneInterruptAtom = Atom.family((paneId: string) =>
  Atom.writable(
    (): null => null,
    // biome-ignore lint/suspicious/noConfusingVoidType: no-argument trigger — void lets callers invoke the setter as interrupt() with no value
    (_ctx, _trigger: void) => {
      runCommand(InterruptRun, { runId: paneId })
    }
  )
)

const REWIND_OUTCOME_TIMEOUT = Duration.seconds(45)

const idle: RewindProgress = { status: 'idle' }

/**
 * Per-pane rewind state and action, keyed by `paneId` (ADR-0018, ADR-0045). Read it for the pane's
 * {@link RewindProgress}; set it with a {@link RewindCommand}. `start` sends the rewind to the pane
 * process and shows it `rewinding`; it does nothing while a rewind runs. The rewind ends `idle`
 * when the pane reports `PaneRewoundToCheckpoint` (the transcript truncation arrives through
 * {@link paneChatAtom}), or `failed` with a sentence to show when the pane reports
 * `PaneRewindFailed` or reports nothing within 45 seconds. It also ends `idle` when the pane
 * crashes, errors or is read from a new snapshot, since its outcome is then unknown. `dismiss` clears a
 * failure. A prompt sent through {@link paneSendAtom} while the rewind runs waits for it and is
 * sent to the conversation the rewind leaves. The atom is kept alive for the renderer's lifetime,
 * so a failure that arrives while the pane's tab is hidden is still shown. Bind with
 * `useAtom(paneRewindAtom(paneId))`.
 */
export const paneRewindAtom = Atom.family((paneId: string) => {
  let current: RewindProgress = idle
  let timer: ReturnType<typeof setTimeout> | undefined
  let setSelf: (next: RewindProgress) => void = () => undefined
  let holdChat: () => void = () => undefined
  let releaseChat: () => void = () => undefined

  const transition = (next: RewindProgress): void => {
    if (next.status !== 'rewinding' && timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    current = next
    setSelf(next)
    if (next.status === 'idle') releaseChat()
    Effect.runSync(
      Effect.logDebug('Rewind progress changed', {
        paneId,
        status: next.status,
        checkpointUuid: next.status === 'idle' ? undefined : next.checkpointUuid
      })
    )
  }
  const abandonRewind = (): void => {
    if (current.status === 'rewinding') transition(idle)
  }

  return Atom.writable(
    (get): RewindProgress => {
      clearTimeout(timer)
      timer = undefined
      current = idle
      setSelf = (next) => get.setSelf(next)
      let release: (() => void) | undefined
      const registry = get.registry
      holdChat = () => {
        release ??= registry.mount(paneChatAtom(paneId))
      }
      releaseChat = () => {
        release?.()
        release = undefined
      }
      const listeners = get.once(rewindListenersAtom(paneId))
      const onSignal = (signal: RewindSignal): void => {
        if (signal === 'abandoned') {
          abandonRewind()
          return
        }
        if (current.status === 'idle' || current.checkpointUuid !== signal.messageUuid) return
        transition(
          signal._tag === 'PaneRewoundToCheckpoint'
            ? idle
            : {
                status: 'failed',
                checkpointUuid: signal.messageUuid,
                message: rewindFailureMessage(signal.cause, signal.detail)
              }
        )
      }
      listeners.add(onSignal)
      get.addFinalizer(() => {
        listeners.delete(onSignal)
        releaseChat()
        clearTimeout(timer)
      })
      return current
    },
    (_ctx, command: RewindCommand) => {
      if (command.type === 'dismiss') {
        if (current.status === 'failed') transition(idle)
        return
      }
      if (current.status === 'rewinding') return
      const { checkpointUuid, resumeAnchorUuid } = command.target
      holdChat()
      transition({ status: 'rewinding', checkpointUuid })
      // @effect-diagnostics-next-line globalTimers:off -- an atom's write function runs outside an Effect runtime; its finalizer clears the timer.
      timer = setTimeout(
        () =>
          transition({
            status: 'failed',
            checkpointUuid,
            message: 'Rewind failed: the agent did not respond.'
          }),
        Duration.toMillis(REWIND_OUTCOME_TIMEOUT)
      )
      runCommand(RewindToCheckpoint, {
        runId: paneId,
        messageUuid: checkpointUuid,
        ...(resumeAnchorUuid !== undefined ? { resumeAnchorUuid } : {})
      })
    }
  ).pipe(Atom.keepAlive)
})
