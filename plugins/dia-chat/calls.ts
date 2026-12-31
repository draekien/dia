import { PathAttachment } from '@dia-plugin/dia-agent-adapters/session'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/**
 * A file or directory under a session's working directory, offered by the `@` path menu. `path`
 * is relative to that directory and `/`-separated.
 */
export const ProjectEntry = Schema.Struct({
  path: Schema.String,
  kind: PathAttachment.fields.kind
})
export type ProjectEntry = typeof ProjectEntry.Type

/** The files and directories under `cwd` the `@` path menu offers; empty when they cannot be read. */
export const ListProjectEntries = Rpc.make('ListProjectEntries', {
  payload: { cwd: Schema.String },
  success: Schema.Array(ProjectEntry)
})
