import { Effect, Schema } from 'effect'

/**
 * Work an agent started that keeps running outside its turn, such as a background shell command
 * or subagent: `taskId` identifies it within its session and `description` is the agent's one-line
 * description of it. `kind` is `command` for a task that runs a shell command and `other` for any
 * other task, such as a subagent. `urls` holds the local `http(s)` URLs a command has printed, one
 * per origin in the order first printed, and is absent until one is printed. A session reports the
 * full set of its running tasks each time the set or a task's `urls` changes.
 */
export const BackgroundTask = Schema.Struct({
  taskId: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(['command', 'other']).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed('other' as const))
  ),
  urls: Schema.optional(Schema.Array(Schema.String))
})
export type BackgroundTask = typeof BackgroundTask.Type
