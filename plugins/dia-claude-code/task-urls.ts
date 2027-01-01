import { stripVTControlCharacters } from 'node:util'
import type { BackgroundTask } from '@dia-plugin/dia-agent-adapters/background-task'
import {
  BackgroundTasksChanged,
  type OutboundMessage
} from '@dia-plugin/dia-agent-adapters/session'
import { Duration, Effect, Option, Schedule, SynchronizedRef } from 'effect'

const POLL_INTERVAL = Duration.seconds(2)
const URL_PATTERN = /https?:\/\/[^\s"'<>`]+/g
const TRAILING_PUNCTUATION = new Set('.,;:!?)}]')
const IPV6_HOST = /\[[0-9a-f:]*\]/gi
const WILDCARD_HOSTS = new Set(['0.0.0.0', '[::]'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const withoutTrailingPunctuation = (candidate: string): string => {
  const hostEnds = new Set(
    Array.from(candidate.matchAll(IPV6_HOST), (match) => match.index + match[0].length - 1)
  )
  let end = candidate.length
  while (TRAILING_PUNCTUATION.has(candidate.charAt(end - 1)) && !hostEnds.has(end - 1)) end -= 1
  return candidate.slice(0, end)
}

const toLocalUrl = (candidate: string): ReadonlyArray<URL> => {
  const trimmed = withoutTrailingPunctuation(candidate)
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
): ReadonlyArray<string> => {
  const firstByOrigin = new Map<string, string>()
  for (const url of [...known, ...found]) {
    const { origin } = new URL(url)
    if (!firstByOrigin.has(origin)) firstByOrigin.set(origin, url)
  }
  return [...firstByOrigin.values()]
}

const keepKnownUrls = (
  next: ReadonlyArray<BackgroundTask>,
  previous: ReadonlyArray<BackgroundTask>
): ReadonlyArray<BackgroundTask> =>
  next.map((task) => {
    const known = previous.find((other) => other.taskId === task.taskId)?.urls
    return known === undefined ? task : { ...task, urls: known }
  })

/** What {@link makeTaskUrlEmitter} sends messages to and reads command output from. */
export interface TaskUrlEmitterOptions {
  readonly emit: (message: OutboundMessage) => Effect.Effect<void>
  readonly readOutput: (taskId: string) => Effect.Effect<Option.Option<string>>
}

/**
 * Wraps a session's `emit` so that each `BackgroundTasksChanged` carries the local URLs its
 * commands have printed. Send every session message through the returned function. A task is read
 * with `readOutput` only when its `kind` is `command`; when a new URL appears, another
 * `BackgroundTasksChanged` is emitted. Reading stops when the scope closes.
 */
export const makeTaskUrlEmitter = Effect.fn('ClaudeCodeSession.makeTaskUrlEmitter')(function* ({
  emit,
  readOutput
}: TaskUrlEmitterOptions) {
  const tasksRef = yield* SynchronizedRef.make<ReadonlyArray<BackgroundTask>>([])

  const report = (tasks: ReadonlyArray<BackgroundTask>) =>
    emit(BackgroundTasksChanged.make({ tasks })).pipe(Effect.as(tasks))

  const addUrls = (taskId: string, found: ReadonlyArray<string>) =>
    SynchronizedRef.updateEffect(
      tasksRef,
      Effect.fnUntraced(function* (tasks) {
        const task = tasks.find((other) => other.taskId === taskId)
        if (task === undefined) return tasks
        const known = task.urls ?? []
        const urls = addNewOrigins(known, found)
        if (urls.length === known.length) return tasks
        yield* Effect.logInfo('A background task printed a local URL', {
          taskId,
          origins: urls.map((url) => new URL(url).origin)
        })
        return yield* report(tasks.map((other) => (other === task ? { ...task, urls } : other)))
      })
    )

  const readUrls = Effect.fnUntraced(function* (taskId: string) {
    const output = yield* readOutput(taskId)
    if (Option.isSome(output)) yield* addUrls(taskId, localUrls(output.value))
  })

  const poll = Effect.flatMap(SynchronizedRef.get(tasksRef), (tasks) =>
    Effect.forEach(
      tasks.filter((task) => task.kind === 'command'),
      (task) => readUrls(task.taskId),
      { concurrency: 'unbounded', discard: true }
    )
  )

  yield* Effect.forkScoped(Effect.repeat(poll, Schedule.spaced(POLL_INTERVAL)))

  return (message: OutboundMessage): Effect.Effect<void> =>
    message._tag === 'BackgroundTasksChanged'
      ? SynchronizedRef.updateEffect(tasksRef, (previous) =>
          report(keepKnownUrls(message.tasks, previous))
        )
      : emit(message)
})
