import { ServiceKey } from '@dia/plugin'
import { type Effect, Predicate, Schema } from 'effect'

/** Why a Creator thread could not start; `message` is the text to show the user. */
export const CreatorUnavailableReason = Schema.Literals([
  'no-meta-repo',
  'no-model',
  'definition-missing',
  'worktree'
])

/** A Creator thread could not start, for `reason`. */
export class CreatorUnavailable extends Schema.TaggedError<CreatorUnavailable>()(
  'CreatorUnavailable',
  { reason: CreatorUnavailableReason, message: Schema.String }
) {}

/**
 * Starts Creator threads from another plugin. `start(text)` opens a Creator thread on a new
 * branch of the meta repo, sends it `text` as the first message, and returns the thread's run id.
 * Its tab is listed under Meta and is not selected. Fails with {@link CreatorUnavailable} when the
 * thread cannot start.
 */
export interface CreatorThreadStarter {
  readonly start: (text: string) => Effect.Effect<string, CreatorUnavailable>
}

/** Whether `value` has the shape of {@link CreatorThreadStarter}: `start` is a function. */
export const isCreatorThreadStarter = (value: unknown): value is CreatorThreadStarter =>
  Predicate.hasProperty(value, 'start') && Predicate.isFunction(value.start)

/**
 * The key `dia-creator` provides its {@link CreatorThreadStarter} under, while Creator mode can
 * start threads. Read it with `ctx.whenProvided`.
 */
export const CreatorThreadStarterKey = ServiceKey.make(
  'creatorThreadStarter',
  isCreatorThreadStarter
)
