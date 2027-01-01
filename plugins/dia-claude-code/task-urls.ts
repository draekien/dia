import { stripVTControlCharacters } from 'node:util'
import type { BackgroundTask } from '@dia-plugin/dia-agent-adapters/background-task'
import {
  BackgroundTasksChanged,
  type OutboundMessage
} from '@dia-plugin/dia-agent-adapters/session'
import { Duration, Effect, Option, Ref, Schedule, Semaphore } from 'effect'

const POLL_INTERVAL = Duration.seconds(2)
const URL_PATTERN = /https?:\/\/[^\s"'<>`]+/g
const TRAILING_PUNCTUATION = /[.,;:!?)}]+$/
const WILDCARD_HOSTS = new Set(['0.0.0.0', '[::]'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const toLocalUrl = (candidate: string): ReadonlyArray<URL> => {
  const trimmed = candidate.replace(TRAILING_PUNCTUATION, '')
  if (!URL.canParse(trimmed)) return []
  const url = new URL(trimmed)
  if (WILDCARD_HOSTS.has(url.hostname)) url.hostname = 'localhost'
  return LOOPBACK_HOSTS.has(url.hostname) ? [url] : []
}

const localUrls = (output: string): ReadonlyArray<string> => {
  const completeLines = output.slice(0, output.lastIndexOf('\n') + 1)
  const candidates = stripVTControlCharacters(completeLines).match(URL_PATTERN) ?? []
  return candidates.flatMap(toLocalUrl).map((url) => url.href)
}

const addNewOrigins = (
  known: ReadonlyArray<string>,
  found: ReadonlyArray<string>
): ReadonlyArray<string> =>
  found.reduce<ReadonlyArray<string>>(
    (urls, url) =>
      urls.some((other) => new URL(other).origin === new URL(url).origin) ? urls : [...urls, url],
    known
  )

const keepKnownUrls = (
  next: ReadonlyArray<BackgroundTask>,
  previous: ReadonlyArray<BackgroundTask>
): ReadonlyArray<BackgroundTask> =>
  next.map((task) => {
    const known = previous.find((other) => other.taskId === task.taskId)?.urls
    return task.urls === undefined || known === undefined ? task : { ...task, urls: known }
  })

/** What {@link makeTaskUrlEmitter} sends messages to and reads command output from. */
export interface TaskUrlEmitterOptions {
  readonly emit: (message: OutboundMessage) => Effect.Effect<void>
  readonly readOutput: (taskId: string) => Effect.Effect<Option.Option<string>>
}

/**
 * Wraps a session's `emit` so that each `BackgroundTasksChanged` carries the local URLs its
 * commands have printed. Send every session message through the returned function. A task is read
 * with `readOutput` only when it has a `urls` field; when a new URL appears, another
 * `BackgroundTasksChanged` is emitted. Reading stops when the scope closes.
 */
export const makeTaskUrlEmitter = Effect.fn('ClaudeCodeSession.makeTaskUrlEmitter')(function* ({
  emit,
  readOutput
}: TaskUrlEmitterOptions) {
  const tasksRef = yield* Ref.make<ReadonlyArray<BackgroundTask>>([])
  const lock = yield* Semaphore.make(1)

  const publish = (tasks: ReadonlyArray<BackgroundTask>) =>
    Ref.set(tasksRef, tasks).pipe(Effect.andThen(emit(BackgroundTasksChanged.make({ tasks }))))

  const addUrls = Effect.fnUntraced(function* (taskId: string, found: ReadonlyArray<string>) {
    const tasks = yield* Ref.get(tasksRef)
    const task = tasks.find((other) => other.taskId === taskId)
    if (task?.urls === undefined) return
    const urls = addNewOrigins(task.urls, found)
    if (urls.length === task.urls.length) return
    yield* Effect.logInfo('A background task printed a local URL', { taskId, urls })
    yield* publish(tasks.map((other) => (other === task ? { ...task, urls } : other)))
  }, lock.withPermits(1))

  const readUrls = Effect.fnUntraced(function* (taskId: string) {
    const output = yield* readOutput(taskId)
    if (Option.isSome(output)) yield* addUrls(taskId, localUrls(output.value))
  })

  const poll = Effect.flatMap(Ref.get(tasksRef), (tasks) =>
    Effect.forEach(
      tasks.filter((task) => task.urls !== undefined),
      (task) => readUrls(task.taskId),
      { discard: true }
    )
  )

  yield* Effect.forkScoped(Effect.repeat(poll, Schedule.spaced(POLL_INTERVAL)))

  return (message: OutboundMessage): Effect.Effect<void> =>
    message._tag === 'BackgroundTasksChanged'
      ? Effect.flatMap(Ref.get(tasksRef), (previous) =>
          publish(keepKnownUrls(message.tasks, previous))
        ).pipe(lock.withPermits(1))
      : emit(message)
})
