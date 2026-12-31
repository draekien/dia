import { ServiceKey } from '@dia/plugin'
import { Effect, Predicate, Schema } from 'effect'

/**
 * A possible secret the push scan found (ADR-0047). `rule` is the rule id and `description` its
 * label; `commit` is the full SHA of the commit that adds it; `file` is the path in that commit,
 * or `null` when the line is in the commit message; `line` is the 1-based line in the file or
 * message. It never carries the secret itself.
 */
export const SecretFinding = Schema.Struct({
  rule: Schema.String,
  description: Schema.String,
  commit: Schema.String,
  file: Schema.NullOr(Schema.String),
  line: Schema.Int
})
export type SecretFinding = typeof SecretFinding.Type

/**
 * The meta repo's push settings: `remoteUrl` is the URL of its `origin` remote with any password
 * replaced by `***`, or `null` when it has none; `branch` is the checked-out branch, or `null`
 * when `HEAD` is detached.
 */
export const MetaRepoState = Schema.TaggedStruct('MetaRepoState', {
  remoteUrl: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String)
})
export type MetaRepoState = typeof MetaRepoState.Type

/** A push succeeded: `commitCount` commits of `branch` were scanned and sent to `remoteUrl`. */
export const MetaRepoPushed = Schema.TaggedStruct('MetaRepoPushed', {
  branch: Schema.String,
  remoteUrl: Schema.String,
  commitCount: Schema.Int
})
export type MetaRepoPushed = typeof MetaRepoPushed.Type

/** A push was refused because the scan found `findings`; nothing was sent to the remote. */
export const MetaRepoPushRefused = Schema.TaggedStruct('MetaRepoPushRefused', {
  findings: Schema.NonEmptyArray(SecretFinding)
})
export type MetaRepoPushRefused = typeof MetaRepoPushRefused.Type

/**
 * A meta repo action could not run or git failed; `message` says why, in a form to show the user,
 * with any password in a URL replaced by `***`.
 */
export const MetaRepoFailed = Schema.TaggedStruct('MetaRepoFailed', { message: Schema.String })
export type MetaRepoFailed = typeof MetaRepoFailed.Type

/** Result of reading or changing the meta repo's remote: {@link MetaRepoState} or {@link MetaRepoFailed}. */
export const MetaRepoStateResult = Schema.Union([MetaRepoState, MetaRepoFailed])
export type MetaRepoStateResult = typeof MetaRepoStateResult.Type

/** Result of a meta repo push: {@link MetaRepoPushed}, {@link MetaRepoPushRefused} or {@link MetaRepoFailed}. */
export const MetaRepoPushResult = Schema.Union([
  MetaRepoPushed,
  MetaRepoPushRefused,
  MetaRepoFailed
])
export type MetaRepoPushResult = typeof MetaRepoPushResult.Type

/**
 * What dia adds to an agent session on top of the agent's own configuration.
 * `systemPromptAppend` is text appended to the agent's system prompt; an empty string appends
 * nothing. `pluginPaths` are absolute paths of local Claude Code plugin directories loaded into
 * the session.
 */
export interface SessionAdditions {
  readonly systemPromptAppend: string
  readonly pluginPaths: ReadonlyArray<string>
}

/**
 * The meta repo (ADR-0025), as the `meta` plugin provides it under {@link MetaRepoKey}. None of its
 * members fails.
 *
 * `directory` is the absolute path of the meta repo's working tree. `forNewSession` reads what the meta repo adds to an agent session now; run it each time a
 * session starts so a change to the repo applies to sessions started after it. `state` reads the
 * remote and branch a push uses. `setRemote` sets the remote to `url` and returns the new state.
 * `push` scans the commits the remote does not have for secrets (ADR-0047) and pushes the current
 * branch only when the scan finds none.
 */
export interface MetaRepo {
  readonly directory: string
  readonly forNewSession: Effect.Effect<SessionAdditions>
  readonly state: Effect.Effect<MetaRepoStateResult>
  readonly setRemote: (url: string) => Effect.Effect<MetaRepoStateResult>
  readonly push: Effect.Effect<MetaRepoPushResult>
}

/**
 * What {@link MetaRepoKey} reads as: a {@link MetaRepo} whose members other than `forNewSession` may
 * be missing, because an older `meta` plugin provides only `forNewSession`. Check `directory` with
 * `typeof repo.directory === 'string'` before using it.
 */
export type SessionMetaRepo = Pick<MetaRepo, 'forNewSession'> &
  Partial<Omit<MetaRepo, 'forNewSession'>>

/** {@link SessionAdditions} that add nothing; use them when no meta repo is provided. */
export const NO_SESSION_ADDITIONS: SessionAdditions = { systemPromptAppend: '', pluginPaths: [] }

const hasSessionMembers = (value: unknown): value is SessionMetaRepo =>
  Predicate.hasProperty(value, 'forNewSession') && Effect.isEffect(value.forNewSession)

/**
 * The key the `meta` plugin provides its {@link MetaRepo} under. It reads as a
 * {@link SessionMetaRepo} and accepts a value whose `forNewSession` is an effect; any other value
 * reads as not provided. Read it with `ctx.whenProvided`, one operation per call (ADR-0055).
 */
export const MetaRepoKey = ServiceKey.make('metaRepo', hasSessionMembers)
