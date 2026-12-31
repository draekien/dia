import type { Attachment } from '@dia-plugin/dia-agent-adapters/session'
import { OutgoingMessage } from '@dia-plugin/dia-agent-adapters/session'
import { Schema } from 'effect'

const Messages = Schema.Array(OutgoingMessage)

/**
 * No turn is running. `queued` is non-empty only when `held` is true. `paused` is true while a hold
 * stops the queue from starting turns.
 */
export const QueueIdle = Schema.TaggedStruct('QueueIdle', {
  queued: Messages,
  held: Schema.Boolean,
  paused: Schema.Boolean
})

/**
 * A turn is running or about to start. `steered` waits for the running turn to end; `queued` waits
 * for the turn after it; `dispatching` counts the `Dispatch` actions whose messages are not yet
 * offered to the SDK. `paused` is true while a hold stops the queue from starting turns.
 */
export const QueueRunning = Schema.TaggedStruct('QueueRunning', {
  queued: Messages,
  held: Schema.Boolean,
  steered: Messages,
  dispatching: Schema.Int,
  paused: Schema.Boolean
})

/** The message queue of one agent session. Start from {@link initialQueueState}. */
export const QueueState = Schema.Union([QueueIdle, QueueRunning])
export type QueueState = typeof QueueState.Type

/** Send `messages` to the SDK as one turn, in order. */
export const DispatchAction = Schema.TaggedStruct('DispatchAction', { messages: Messages })

/** Interrupt the running turn. */
export const InterruptAction = Schema.TaggedStruct('InterruptAction', {})

/** Report the queue to the renderer. */
export const QueueChangedAction = Schema.TaggedStruct('QueueChangedAction', {
  queued: Messages,
  held: Schema.Boolean,
  paused: Schema.Boolean
})

/** A side effect a transition asks the session to perform, in list order. */
export const QueueAction = Schema.Union([DispatchAction, InterruptAction, QueueChangedAction])
export type QueueAction = typeof QueueAction.Type

/**
 * The result of a transition, in the `[result, next state]` order `Ref.modify` takes, so a
 * transition can be passed to `Ref.modify` directly.
 */
export type QueueTransition = readonly [ReadonlyArray<QueueAction>, QueueState]

/** The state of a session that has not sent anything. */
export const initialQueueState: QueueState = QueueIdle.make({
  queued: [],
  held: false,
  paused: false
})

type Queued = ReadonlyArray<OutgoingMessage>

const heldFor = (queued: Queued, held: boolean) => held && queued.length > 0

const queueChanged = (queued: Queued, held: boolean, paused: boolean) =>
  QueueChangedAction.make({ queued, held: heldFor(queued, held || paused), paused })

const idle = (queued: Queued, held: boolean, paused: boolean) =>
  QueueIdle.make({ queued, held: heldFor(queued, held || paused), paused })

const running = (state: typeof QueueRunning.Type, changes: Partial<typeof QueueRunning.Type>) =>
  QueueRunning.make({ ...state, ...changes })

const steerTurn = (
  state: typeof QueueRunning.Type,
  message: OutgoingMessage
): readonly [ReadonlyArray<QueueAction>, typeof QueueRunning.Type] =>
  state.steered.length > 0
    ? [[], running(state, { steered: [...state.steered, message] })]
    : [[InterruptAction.make({})], running(state, { steered: [message], held: false })]

const dispatchNow = (
  messages: Queued,
  queued: Queued = [],
  held = false,
  paused = false
): QueueTransition => [
  [DispatchAction.make({ messages })],
  QueueRunning.make({ queued, held, steered: [], dispatching: 1, paused })
]

const appendWhilePaused = (state: QueueState, message: OutgoingMessage): QueueTransition => {
  const queued = [...state.queued, message]
  return [
    [queueChanged(queued, true, true)],
    state._tag === 'QueueIdle' ? idle(queued, true, true) : running(state, { queued, held: true })
  ]
}

/**
 * A user sends `message` in `mode`. With no turn running it is dispatched at once, after any held
 * queue; during a turn `queue` appends it to the queue and `steer` interrupts the turn so the
 * message runs next. Either send during a turn releases a held queue. A steer that arrives after a
 * turn ended but before the next batch is offered has no turn to interrupt and is queued. While
 * paused, a send in either mode joins the queue, which stays held.
 */
export const send =
  (message: OutgoingMessage, mode: 'queue' | 'steer') =>
  (state: QueueState): QueueTransition => {
    if (state.paused) return appendWhilePaused(state, message)
    if (state._tag === 'QueueIdle') {
      const [actions, next] = dispatchNow([...state.queued, message])
      return [
        state.queued.length > 0 ? [queueChanged([], false, false), ...actions] : actions,
        next
      ]
    }
    if (mode === 'queue' || state.dispatching > 0) {
      const queued = [...state.queued, message]
      return [[queueChanged(queued, false, false)], running(state, { queued, held: false })]
    }
    const [actions, next] = steerTurn(state, message)
    return [
      next.held !== state.held
        ? [...actions, queueChanged(next.queued, next.held, false)]
        : actions,
      next
    ]
  }

/**
 * The session resumes a parked turn with `message`. With no turn running it is dispatched alone,
 * ahead of any held queue, and the queue is released to run after it. During a turn nothing
 * changes. While paused it joins the front of the queue and is dispatched first when the queue is
 * released.
 */
export const resume =
  (message: OutgoingMessage) =>
  (state: QueueState): QueueTransition => {
    if (state._tag === 'QueueRunning') return [[], state]
    if (state.paused) {
      const queued = [message, ...state.queued]
      return [[queueChanged(queued, true, true)], idle(queued, true, true)]
    }
    const [actions, next] = dispatchNow([message], state.queued, false)
    return [state.held ? [queueChanged(state.queued, false, false), ...actions] : actions, next]
  }

/**
 * The running turn ended; `ok` is false for a failed turn. Steered messages run next; otherwise the
 * queue runs next unless it is held, paused or the turn failed, in which case it is held.
 */
export const turnEnded =
  (ok: boolean) =>
  (state: QueueState): QueueTransition => {
    if (state._tag === 'QueueIdle') return [[], state]
    if (state.steered.length > 0) {
      return [
        [DispatchAction.make({ messages: state.steered })],
        running(state, { steered: [], dispatching: state.dispatching + 1 })
      ]
    }
    if (state.queued.length > 0 && ok && !state.held && !state.paused) {
      return [
        [queueChanged([], false, false), DispatchAction.make({ messages: state.queued })],
        running(state, { queued: [], dispatching: state.dispatching + 1 })
      ]
    }
    if (state.queued.length > 0 && !ok) {
      return [
        [queueChanged(state.queued, true, state.paused)],
        idle(state.queued, true, state.paused)
      ]
    }
    return [[], idle(state.queued, state.held, state.paused)]
  }

/**
 * The user pressed stop. The running turn is interrupted; steered messages join the front of the
 * queue, a held queue is released, and the queue runs as one turn when the interrupted turn ends.
 */
export const stopRequested = (state: QueueState): QueueTransition => {
  if (state._tag === 'QueueIdle') return [[InterruptAction.make({})], state]
  const queued = [...state.steered, ...state.queued]
  const changed = state.steered.length > 0 || state.held
  return [
    [InterruptAction.make({}), ...(changed ? [queueChanged(queued, false, state.paused)] : [])],
    running(state, { queued, held: false, steered: [] })
  ]
}

/** A `Dispatch` action finished offering its messages, or was skipped. */
export const dispatchEnded = (state: QueueState): QueueTransition =>
  state._tag === 'QueueIdle'
    ? [[], state]
    : [[], running(state, { dispatching: Math.max(0, state.dispatching - 1) })]

const replaceQueued = (state: QueueState, queued: Queued): QueueTransition => [
  [queueChanged(queued, state.held, state.paused)],
  state._tag === 'QueueIdle'
    ? idle(queued, state.held, state.paused)
    : running(state, { queued, held: heldFor(queued, state.held) })
]

/**
 * The user changed the text of queued message `id`, and its attachments when `attachments` is
 * given. A message no longer queued is left alone, and the current queue is reported so the
 * renderer drops it.
 */
export const edit =
  (id: string, text: string, attachments?: ReadonlyArray<Attachment>) =>
  (state: QueueState): QueueTransition =>
    replaceQueued(
      state,
      state.queued.map((message) =>
        message.id === id
          ? { ...message, text, ...(attachments !== undefined ? { attachments } : {}) }
          : message
      )
    )

/**
 * The user removed queued message `id`. A message no longer queued is left alone, and the current
 * queue is reported so the renderer drops it.
 */
export const remove =
  (id: string) =>
  (state: QueueState): QueueTransition =>
    replaceQueued(
      state,
      state.queued.filter((message) => message.id !== id)
    )

/**
 * The user asked for queued message `id` to be sent now instead of waiting for the turn to end.
 * During a turn it steers: the turn is interrupted and the message runs next, and the rest of the
 * queue still waits for the turn after, held if it was held. With no turn running a held queue
 * sends the message alone and the rest stays held. While a batch is being offered there is no turn
 * to interrupt yet, so the message moves to the front of the queue and the queue is released, or
 * a held queue would keep it; while paused it waits for the running turn instead, ahead of the
 * queue. A message no longer queued is left alone.
 */
export const sendNow =
  (id: string) =>
  (state: QueueState): QueueTransition => {
    const message = state.queued.find((queued) => queued.id === id)
    if (message === undefined) return [[], state]
    const rest = state.queued.filter((queued) => queued.id !== id)
    if (state._tag === 'QueueIdle') {
      const [actions, next] = dispatchNow([message], rest, true, state.paused)
      return [[queueChanged(rest, true, state.paused), ...actions], next]
    }
    if (state.dispatching > 0 && state.paused) {
      return [
        [queueChanged(rest, state.held, true)],
        running(state, { queued: rest, steered: [...state.steered, message] })
      ]
    }
    if (state.dispatching > 0) {
      const queued = [message, ...rest]
      return [[queueChanged(queued, false, false)], running(state, { queued, held: false })]
    }
    const [actions, steered] = steerTurn(running(state, { queued: rest }), message)
    const next = running(steered, { held: heldFor(rest, state.held) })
    return [[...actions, queueChanged(rest, next.held, state.paused)], next]
  }

/**
 * The session rewound to a checkpoint and its query was replaced; the turn that was running is
 * gone. Steered messages join the front of the queue, which is held. The state stays running while
 * a `Dispatch` has not offered its messages yet.
 */
export const rewound = (state: QueueState): QueueTransition => {
  const queued = state._tag === 'QueueIdle' ? state.queued : [...state.steered, ...state.queued]
  const held = queued.length > 0
  const next =
    state._tag === 'QueueRunning' && state.dispatching > 0
      ? running(state, { queued, held, steered: [] })
      : idle(queued, held, state.paused)
  return [[queueChanged(queued, held, state.paused)], next]
}

/** The session ended; nothing queued will be sent. A pause stays until it is released. */
export const sessionEnded = (state: QueueState): QueueTransition => [
  [queueChanged([], false, state.paused)],
  idle([], false, state.paused)
]

/**
 * A hold opened: the queue starts no turn until {@link released}. A running turn continues.
 * Pass it to `Ref.modify` when the session's first hold opens.
 */
export const paused = (state: QueueState): QueueTransition => {
  if (state.paused) return [[], state]
  const next =
    state._tag === 'QueueIdle'
      ? idle(state.queued, state.held, true)
      : running(state, { paused: true })
  return [[queueChanged(next.queued, next.held, true)], next]
}

/**
 * The last hold closed. With no turn running, a non-empty queue is dispatched as one turn; during a
 * turn the queue runs when the turn ends. Pass it to `Ref.modify` when the session's last hold
 * closes.
 */
export const released = (state: QueueState): QueueTransition => {
  if (!state.paused) return [[], state]
  if (state._tag === 'QueueIdle' && state.queued.length > 0) {
    const [actions, next] = dispatchNow(state.queued)
    return [[queueChanged([], false, false), ...actions], next]
  }
  if (state._tag === 'QueueIdle') {
    return [[queueChanged([], false, false)], idle([], false, false)]
  }
  return [
    [queueChanged(state.queued, false, false)],
    running(state, { held: false, paused: false })
  ]
}

/** The queue as the renderer shows it. */
export const snapshotOf = (state: QueueState) => ({
  queued: state.queued,
  held: heldFor(state.queued, state.held || state.paused),
  paused: state.paused
})
