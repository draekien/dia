import { PathAttachment } from '@dia-plugin/dia-agent-adapters/session'
import { describe, expect, it } from 'vitest'
import {
  DispatchAction,
  dispatchEnded,
  edit,
  InterruptAction,
  initialQueueState,
  paused,
  QueueChangedAction,
  QueueIdle,
  QueueRunning,
  released,
  remove,
  resume,
  rewound,
  send,
  sendNow,
  sessionEnded,
  stopRequested,
  turnEnded
} from './message-queue'

const a = { id: 'm-a', text: 'first' }
const b = { id: 'm-b', text: 'second' }
const c = { id: 'm-c', text: 'third' }

const runningWith = (changes: Partial<typeof QueueRunning.Type> = {}) =>
  QueueRunning.make({
    queued: [],
    held: false,
    steered: [],
    dispatching: 0,
    paused: false,
    ...changes
  })

describe('send', () => {
  it('dispatches a message at once when no turn is running, in either mode', () => {
    for (const mode of ['queue', 'steer'] as const) {
      const [actions, next] = send(a, mode)(initialQueueState)
      expect(actions).toEqual([DispatchAction.make({ messages: [a] })])
      expect(next).toEqual(runningWith({ dispatching: 1 }))
    }
  })

  it('dispatches a held queue ahead of the new message and reports the queue empty', () => {
    const [actions, next] = send(
      c,
      'queue'
    )(QueueIdle.make({ queued: [a, b], held: true, paused: false }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [], held: false, paused: false }),
      DispatchAction.make({ messages: [a, b, c] })
    ])
    expect(next).toEqual(runningWith({ dispatching: 1 }))
  })

  it('appends to the queue during a turn without interrupting it', () => {
    const [actions, next] = send(b, 'queue')(runningWith({ queued: [a] }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a, b], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a, b] }))
  })

  it('releases a held queue when queueing during a turn, so it drains when the turn ends', () => {
    const [actions, next] = send(b, 'queue')(runningWith({ queued: [a], held: true }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a, b], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a, b] }))
  })

  it('interrupts the turn and keeps the queue when steering', () => {
    const [actions, next] = send(b, 'steer')(runningWith({ queued: [a] }))
    expect(actions).toEqual([InterruptAction.make({})])
    expect(next).toEqual(runningWith({ queued: [a], steered: [b] }))
  })

  it('queues a steer that arrives after the turn ended but before the next batch is offered', () => {
    const [actions, next] = send(b, 'steer')(runningWith({ queued: [a], dispatching: 1 }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a, b], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a, b], dispatching: 1 }))
  })

  it('does not interrupt twice when a second steer arrives before the turn ends', () => {
    const [actions, next] = send(c, 'steer')(runningWith({ steered: [b] }))
    expect(actions).toEqual([])
    expect(next).toEqual(runningWith({ steered: [b, c] }))
  })

  it('releases a held queue when steering, so it drains after the steer turn', () => {
    const [actions, next] = send(b, 'steer')(runningWith({ queued: [a], held: true }))
    expect(actions).toEqual([
      InterruptAction.make({}),
      QueueChangedAction.make({ queued: [a], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a], steered: [b] }))
  })
})

describe('turnEnded', () => {
  it('dispatches steered messages alone and leaves the queue for the turn after', () => {
    const [actions, next] = turnEnded(true)(runningWith({ queued: [a], steered: [b] }))
    expect(actions).toEqual([DispatchAction.make({ messages: [b] })])
    expect(next).toEqual(runningWith({ queued: [a], dispatching: 1 }))
  })

  it('dispatches the whole queue as one turn, in order, and reports it empty', () => {
    const [actions, next] = turnEnded(true)(runningWith({ queued: [a, b, c] }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [], held: false, paused: false }),
      DispatchAction.make({ messages: [a, b, c] })
    ])
    expect(next).toEqual(runningWith({ dispatching: 1 }))
  })

  it('holds the queue after a failed turn', () => {
    const [actions, next] = turnEnded(false)(runningWith({ queued: [a] }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [a], held: true, paused: false })])
    expect(next).toEqual(QueueIdle.make({ queued: [a], held: true, paused: false }))
  })

  it('keeps a held queue held when the turn completes', () => {
    const [actions, next] = turnEnded(true)(runningWith({ queued: [a], held: true }))
    expect(actions).toEqual([])
    expect(next).toEqual(QueueIdle.make({ queued: [a], held: true, paused: false }))
  })

  it('goes idle with nothing to send', () => {
    expect(turnEnded(true)(runningWith())).toEqual([[], initialQueueState])
  })

  it('ignores a turn the CLI started while idle', () => {
    const state = QueueIdle.make({ queued: [a], held: true, paused: false })
    expect(turnEnded(true)(state)).toEqual([[], state])
  })
})

describe('stopRequested', () => {
  it('interrupts and leaves the queue to run when the interrupted turn ends', () => {
    const [actions, next] = stopRequested(runningWith({ queued: [a] }))
    expect(actions).toEqual([InterruptAction.make({})])
    expect(next).toEqual(runningWith({ queued: [a] }))
  })

  it('moves steered messages to the front of the queue', () => {
    const [actions, next] = stopRequested(runningWith({ queued: [a], steered: [b] }))
    expect(actions).toEqual([
      InterruptAction.make({}),
      QueueChangedAction.make({ queued: [b, a], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [b, a] }))
  })

  it('releases a held queue', () => {
    const [actions, next] = stopRequested(runningWith({ queued: [a], held: true }))
    expect(actions).toEqual([
      InterruptAction.make({}),
      QueueChangedAction.make({ queued: [a], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a] }))
  })

  it('sends the queue as one turn once the interrupted turn ends', () => {
    const [, stopped] = stopRequested(runningWith({ queued: [a], steered: [b] }))
    const [actions] = turnEnded(true)(stopped)
    expect(actions).toContainEqual(DispatchAction.make({ messages: [b, a] }))
  })

  it('only interrupts when nothing waits', () => {
    expect(stopRequested(runningWith())).toEqual([[InterruptAction.make({})], runningWith()])
  })

  it('still interrupts while idle, for a turn the CLI started', () => {
    expect(stopRequested(initialQueueState)).toEqual([
      [InterruptAction.make({})],
      initialQueueState
    ])
  })
})

describe('edit and remove', () => {
  it('replaces the text of a queued message', () => {
    const [actions, next] = edit(a.id, 'changed')(runningWith({ queued: [a, b] }))
    const queued = [{ id: a.id, text: 'changed' }, b]
    expect(actions).toEqual([QueueChangedAction.make({ queued, held: false, paused: false })])
    expect(next).toEqual(runningWith({ queued }))
  })

  it('keeps the attachments of a queued message whose text is edited', () => {
    const attached = { ...a, attachments: [PathAttachment.make({ path: 'F:/a.ts', kind: 'file' })] }
    const [, next] = edit(a.id, 'changed')(runningWith({ queued: [attached] }))
    expect(next).toEqual(runningWith({ queued: [{ ...attached, text: 'changed' }] }))
  })

  it('replaces the attachments of a queued message when the edit carries them', () => {
    const attached = { ...a, attachments: [PathAttachment.make({ path: 'F:/a.ts', kind: 'file' })] }
    const [, next] = edit(a.id, 'changed', [])(runningWith({ queued: [attached] }))
    expect(next).toEqual(runningWith({ queued: [{ ...a, text: 'changed', attachments: [] }] }))
  })

  it('removes a queued message', () => {
    const [actions, next] = remove(a.id)(runningWith({ queued: [a, b] }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [b], held: false, paused: false })])
    expect(next).toEqual(runningWith({ queued: [b] }))
  })

  it('clears the hold when the last held message is removed', () => {
    const [actions, next] = remove(a.id)(QueueIdle.make({ queued: [a], held: true, paused: false }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [], held: false, paused: false })])
    expect(next).toEqual(initialQueueState)
  })

  it('reports the current queue unchanged for a message that was already sent', () => {
    const state = runningWith({ queued: [b] })
    expect(edit(a.id, 'late')(state)).toEqual([
      [QueueChangedAction.make({ queued: [b], held: false, paused: false })],
      state
    ])
    expect(remove(a.id)(state)).toEqual([
      [QueueChangedAction.make({ queued: [b], held: false, paused: false })],
      state
    ])
  })
})

describe('rewound', () => {
  it('goes idle and holds the queue with steered messages in front', () => {
    const [actions, next] = rewound(runningWith({ queued: [a], steered: [b] }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [b, a], held: true, paused: false })
    ])
    expect(next).toEqual(QueueIdle.make({ queued: [b, a], held: true, paused: false }))
  })

  it('stays running while a dispatch has not offered its messages', () => {
    const [, next] = rewound(runningWith({ dispatching: 1 }))
    expect(next).toEqual(runningWith({ dispatching: 1 }))
  })
})

describe('dispatchEnded', () => {
  it('counts down pending dispatches', () => {
    expect(dispatchEnded(runningWith({ dispatching: 2 }))).toEqual([
      [],
      runningWith({ dispatching: 1 })
    ])
  })
})

describe('sessionEnded', () => {
  it('empties the queue and reports it', () => {
    expect(sessionEnded(runningWith({ queued: [a], steered: [b] }))).toEqual([
      [QueueChangedAction.make({ queued: [], held: false, paused: false })],
      initialQueueState
    ])
  })
})

describe('resume', () => {
  const resumeMessage = { id: 'm-r', text: 'continue' }

  it('dispatches the resume message ahead of a held queue and releases the queue', () => {
    const [actions, next] = resume(resumeMessage)(
      QueueIdle.make({ queued: [a, b], held: true, paused: false })
    )
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a, b], held: false, paused: false }),
      DispatchAction.make({ messages: [resumeMessage] })
    ])
    expect(next).toEqual(runningWith({ queued: [a, b], dispatching: 1 }))
  })

  it('sends the released queue once the resumed turn ends', () => {
    const [, resumed] = resume(resumeMessage)(
      QueueIdle.make({ queued: [a], held: true, paused: false })
    )
    const [, dispatched] = dispatchEnded(resumed)
    const [actions] = turnEnded(true)(dispatched)
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [], held: false, paused: false }),
      DispatchAction.make({ messages: [a] })
    ])
  })

  it('dispatches the resume message alone when nothing is queued', () => {
    const [actions, next] = resume(resumeMessage)(initialQueueState)
    expect(actions).toEqual([DispatchAction.make({ messages: [resumeMessage] })])
    expect(next).toEqual(runningWith({ dispatching: 1 }))
  })

  it('does nothing while a turn is running', () => {
    const state = runningWith({ queued: [a] })
    expect(resume(resumeMessage)(state)).toEqual([[], state])
  })
})

describe('sendNow', () => {
  it('steers a queued message into the running turn and keeps the rest queued in order', () => {
    const [actions, next] = sendNow(b.id)(runningWith({ queued: [a, b, c] }))
    expect(actions).toEqual([
      InterruptAction.make({}),
      QueueChangedAction.make({ queued: [a, c], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [a, c], steered: [b] }))
  })

  it('joins messages already steered without a second interrupt', () => {
    const [actions, next] = sendNow(b.id)(runningWith({ queued: [b], steered: [a] }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [], held: false, paused: false })])
    expect(next).toEqual(runningWith({ steered: [a, b] }))
  })

  it('keeps the rest of a held queue held when steering', () => {
    const [actions, next] = sendNow(a.id)(runningWith({ queued: [a, b], held: true }))
    expect(actions).toEqual([
      InterruptAction.make({}),
      QueueChangedAction.make({ queued: [b], held: true, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [b], held: true, steered: [a] }))
  })

  it('releases a held queue while a batch is being offered, so the message is not held', () => {
    const [actions, next] = sendNow(b.id)(
      runningWith({ queued: [a, b], held: true, dispatching: 1 })
    )
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [b, a], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [b, a], dispatching: 1 }))
  })

  it('moves the message to the front of the queue while a batch is being offered', () => {
    const [actions, next] = sendNow(c.id)(runningWith({ queued: [a, b, c], dispatching: 1 }))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [c, a, b], held: false, paused: false })
    ])
    expect(next).toEqual(runningWith({ queued: [c, a, b], dispatching: 1 }))
  })

  it('dispatches the message alone from a held queue and keeps the rest held', () => {
    const [actions, next] = sendNow(b.id)(
      QueueIdle.make({ queued: [a, b, c], held: true, paused: false })
    )
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a, c], held: true, paused: false }),
      DispatchAction.make({ messages: [b] })
    ])
    expect(next).toEqual(runningWith({ queued: [a, c], held: true, dispatching: 1 }))
  })

  it('keeps the rest held after the turn the message started ends', () => {
    const [, sent] = sendNow(b.id)(QueueIdle.make({ queued: [a, b], held: true, paused: false }))
    const [, offered] = dispatchEnded(sent)
    const [actions, next] = turnEnded(true)(offered)
    expect(actions).toEqual([])
    expect(next).toEqual(QueueIdle.make({ queued: [a], held: true, paused: false }))
  })

  it('changes nothing for an id that is no longer queued', () => {
    for (const state of [
      initialQueueState,
      runningWith({ queued: [a] }),
      QueueIdle.make({ queued: [a], held: true, paused: false })
    ]) {
      expect(sendNow('m-gone')(state)).toEqual([[], state])
    }
  })
})

describe('a paused queue', () => {
  const pausedIdle = (queued: ReadonlyArray<typeof a> = []) =>
    QueueIdle.make({ queued, held: queued.length > 0, paused: true })

  it('starts no turn for a send in either mode, and reports the queue held and paused', () => {
    for (const mode of ['queue', 'steer'] as const) {
      const [actions, next] = send(a, mode)(pausedIdle())
      expect(actions).toEqual([QueueChangedAction.make({ queued: [a], held: true, paused: true })])
      expect(next).toEqual(pausedIdle([a]))
    }
  })

  it('appends a steer during a turn without interrupting it', () => {
    const [actions, next] = send(b, 'steer')(runningWith({ queued: [a], paused: true }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [a, b], held: true, paused: true })])
    expect(next).toEqual(runningWith({ queued: [a, b], held: true, paused: true }))
  })

  it('dispatches nothing from the queue when the turn ends', () => {
    const [actions, next] = turnEnded(true)(runningWith({ queued: [a], paused: true }))
    expect(actions).toEqual([])
    expect(next).toEqual(pausedIdle([a]))
  })

  it('still dispatches a message sent with send now that waited for the turn to end', () => {
    const [actions] = turnEnded(true)(runningWith({ queued: [a], steered: [b], paused: true }))
    expect(actions).toEqual([DispatchAction.make({ messages: [b] })])
  })

  it('dispatches only the message sent with send now, and keeps the rest queued', () => {
    const [actions, next] = sendNow(b.id)(pausedIdle([a, b]))
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [a], held: true, paused: true }),
      DispatchAction.make({ messages: [b] })
    ])
    expect(next).toEqual(runningWith({ queued: [a], held: true, dispatching: 1, paused: true }))
  })

  it('makes a send now that arrives while a batch is offered wait for that turn, ahead of the queue', () => {
    const [, next] = sendNow(b.id)(runningWith({ queued: [a, b], dispatching: 1, paused: true }))
    const [actions] = turnEnded(true)(next)
    expect(actions).toEqual([DispatchAction.make({ messages: [b] })])
  })

  it('puts a resume at the front of the queue, so it is dispatched first on release', () => {
    const [, withResume] = resume(c)(pausedIdle([a]))
    const [actions, next] = released(withResume)
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [], held: false, paused: false }),
      DispatchAction.make({ messages: [c, a] })
    ])
    expect(next).toEqual(runningWith({ dispatching: 1 }))
  })

  it('reports the queue not paused and dispatches nothing when released with an empty queue', () => {
    const [actions, next] = released(pausedIdle())
    expect(actions).toEqual([QueueChangedAction.make({ queued: [], held: false, paused: false })])
    expect(next).toEqual(initialQueueState)
  })

  it('runs the queue when the turn ends after a release during that turn', () => {
    const [, releasedState] = released(runningWith({ queued: [a], held: true, paused: true }))
    const [actions] = turnEnded(true)(releasedState)
    expect(actions).toEqual([
      QueueChangedAction.make({ queued: [], held: false, paused: false }),
      DispatchAction.make({ messages: [a] })
    ])
  })

  it('pauses a running turn without stopping it, and leaves a paused queue as it is', () => {
    const [actions, next] = paused(runningWith({ queued: [a] }))
    expect(actions).toEqual([QueueChangedAction.make({ queued: [a], held: true, paused: true })])
    expect(next).toEqual(runningWith({ queued: [a], paused: true }))
    expect(paused(next)).toEqual([[], next])
  })

  it('stays paused through a stop, a rewind and the end of the session', () => {
    const running = runningWith({ queued: [a], paused: true })
    expect(stopRequested(running)[1].paused).toBe(true)
    expect(rewound(running)[1].paused).toBe(true)
    expect(sessionEnded(running)[1]).toEqual(pausedIdle())
  })
})
