import { Schema } from 'effect'

/**
 * Work an agent started that keeps running outside its turn, such as a background shell command
 * or subagent: `taskId` identifies it within its session and `description` is the agent's one-line
 * description of it. `urls` holds the local `http(s)` URLs the task's command has printed, one per
 * origin in the order first printed; it is absent for a task that runs no command and empty for a
 * command that has printed none. A session reports the full set of its running tasks each time the
 * set or a task's `urls` changes.
 */
export const BackgroundTask = Schema.Struct({
  taskId: Schema.String,
  description: Schema.String,
  urls: Schema.optional(Schema.Array(Schema.String))
})
export type BackgroundTask = typeof BackgroundTask.Type
