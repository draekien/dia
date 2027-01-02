import { Schema } from 'effect'

/**
 * A file sent to the agent as a content block: `name` is the file name shown on its chip,
 * `mediaType` one of the adapter's {@link AttachmentType}s, and `data` the file bytes in base64.
 */
export const ContentAttachment = Schema.TaggedStruct('ContentAttachment', {
  name: Schema.String,
  mediaType: Schema.String,
  data: Schema.String
})
export type ContentAttachment = typeof ContentAttachment.Type

/** Whether a {@link PathAttachment} names a file or a directory. */
export const PathKind = Schema.Literals(['file', 'directory'])
export type PathKind = typeof PathKind.Type

/**
 * A file or directory sent to the agent as its absolute `path`, for the agent to read with its
 * own tools. `missing` is true when the path did not exist when the message was sent; the path is
 * sent anyway.
 */
export const PathAttachment = Schema.TaggedStruct('PathAttachment', {
  path: Schema.String,
  kind: PathKind,
  missing: Schema.optional(Schema.Boolean)
})
export type PathAttachment = typeof PathAttachment.Type

/** A comment on an issue. `author` is the commenter's login; `at` is epoch milliseconds. */
export const IssueComment = Schema.Struct({
  author: Schema.String,
  body: Schema.String,
  at: Schema.Finite
})
export type IssueComment = typeof IssueComment.Type

/**
 * An issue sent to the agent as the snapshot the user read when attaching it. `adapter` is the
 * name of the plugin that produced it and only labels the chip; `id` is meaningful to that
 * adapter alone; `key` is what the user reads (`#412`, `ENG-12`). `truncated` is true when the
 * issue registry cut `body` or `comments` to its snapshot limits.
 */
export const IssueAttachment = Schema.TaggedStruct('IssueAttachment', {
  adapter: Schema.String,
  id: Schema.String,
  key: Schema.String,
  title: Schema.String,
  url: Schema.String,
  labels: Schema.Array(Schema.String),
  body: Schema.String,
  comments: Schema.Array(IssueComment),
  truncated: Schema.Boolean
})
export type IssueAttachment = typeof IssueAttachment.Type

/** Material attached to a user message; match on `_tag`. */
export const Attachment = Schema.Union([ContentAttachment, PathAttachment, IssueAttachment])
export type Attachment = typeof Attachment.Type

const TRUNCATED_NOTICE = '[The issue text above was shortened: the body or some comments were cut.]'

/**
 * The text an agent adapter sends for `attachment`: the line `Issue <key> <title> <url>`, a
 * `Labels: a, b` line when it has labels, then the body when it is not empty, then each comment as
 * `<author>: <body>`, then a notice line when `truncated` is true. Parts are separated by a blank line. An agent adapter may render an issue
 * differently.
 */
export const issueAttachmentText = (attachment: IssueAttachment): string => {
  const header = [
    `Issue ${attachment.key} ${attachment.title} ${attachment.url}`,
    ...(attachment.labels.length > 0 ? [`Labels: ${attachment.labels.join(', ')}`] : [])
  ].join('\n')
  return [
    header,
    ...(attachment.body === '' ? [] : [attachment.body]),
    ...attachment.comments.map((comment) => `${comment.author}: ${comment.body}`),
    ...(attachment.truncated ? [TRUNCATED_NOTICE] : [])
  ].join('\n\n')
}

/**
 * A file type the agent adapter accepts as a content block: files of `mediaType` up to
 * `maxBytes` are sent as a `block` content block; any other file is sent as its path.
 */
export const AttachmentType = Schema.Struct({
  mediaType: Schema.String,
  block: Schema.Literal('image'),
  maxBytes: Schema.Int
})
export type AttachmentType = typeof AttachmentType.Type
