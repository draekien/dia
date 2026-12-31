import { Schema } from 'effect'
import { ConversationMessage, SessionId } from './conversation'
import { JsonRecord } from './json-record'

/** A count of UTF-8 bytes of a tool call's input that have arrived while it streams; positive. */
export const InputBytes = Schema.Int.check(Schema.isGreaterThan(0))

/** A message in an agent's conversation was created, grew while streaming, or was finalised. `itemId` names the item across its updates. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const MessageUpdated = Schema.TaggedStruct('MessageUpdated', {
  itemId: Schema.String,
  message: ConversationMessage,
  streaming: Schema.Boolean,
  parentToolCallId: Schema.optional(Schema.String)
})
export type MessageUpdated = typeof MessageUpdated.Type

/** One span of the agent's extended-thinking text was created, grew, or was finalised. `itemId` names the span across its updates. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const ReasoningUpdated = Schema.TaggedStruct('ReasoningUpdated', {
  itemId: Schema.String,
  text: Schema.String,
  streaming: Schema.Boolean,
  parentToolCallId: Schema.optional(Schema.String)
})
export type ReasoningUpdated = typeof ReasoningUpdated.Type

/** The agent began a tool call. The call's item id is `toolCallId`. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const ToolCallStarted = Schema.TaggedStruct('ToolCallStarted', {
  toolCallId: Schema.String,
  toolName: Schema.String,
  parentToolCallId: Schema.optional(Schema.String)
})
export type ToolCallStarted = typeof ToolCallStarted.Type

/** A tool call finished, with the input it ran with, its output flattened to text, and whether it failed. `imagePaths` names the image files its result showed; absent when it showed none. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const ToolCallCompleted = Schema.TaggedStruct('ToolCallCompleted', {
  toolCallId: Schema.String,
  toolName: Schema.String,
  input: JsonRecord,
  output: Schema.String,
  isError: Schema.Boolean,
  imagePaths: Schema.optional(Schema.Array(Schema.String)),
  parentToolCallId: Schema.optional(Schema.String)
})
export type ToolCallCompleted = typeof ToolCallCompleted.Type

/** How many characters of a tool call's output an agent event keeps; {@link capToolOutput} cuts longer output to it. */
export const TOOL_OUTPUT_LIMIT = 256 * 1024

/**
 * Returns `output` unchanged when it is at most {@link TOOL_OUTPUT_LIMIT} characters, otherwise its
 * first {@link TOOL_OUTPUT_LIMIT} characters (one fewer when the cut would split a surrogate pair)
 * followed by a line saying how many were cut. Apply it
 * to a tool call's output before storing it in {@link ToolCallCompleted}.
 */
export const capToolOutput = (output: string): string => {
  if (output.length <= TOOL_OUTPUT_LIMIT) return output
  const endsInHighSurrogate = /[\uD800-\uDBFF]/.test(output[TOOL_OUTPUT_LIMIT - 1])
  const kept = endsInHighSurrogate ? TOOL_OUTPUT_LIMIT - 1 : TOOL_OUTPUT_LIMIT
  return `${output.slice(0, kept)}\n[output truncated: ${output.length - kept} characters omitted]`
}

/** The agent's conversation continues in SDK session `sessionId` from this event on (start, `/clear`, compaction, fork). */
export const SessionBound = Schema.TaggedStruct('SessionBound', { sessionId: SessionId })
export type SessionBound = typeof SessionBound.Type

/** The agent was created from the existing SDK session `sessionId`. */
export const AgentImported = Schema.TaggedStruct('AgentImported', { sessionId: SessionId })
export type AgentImported = typeof AgentImported.Type

/** The agent was archived. */
export const AgentArchived = Schema.TaggedStruct('AgentArchived', {})
export type AgentArchived = typeof AgentArchived.Type

/** The agent was unarchived. */
export const AgentUnarchived = Schema.TaggedStruct('AgentUnarchived', {})
export type AgentUnarchived = typeof AgentUnarchived.Type

/** The conversation was cleared (`/clear`): the agent's items before this event are no longer shown. */
export const ConversationCleared = Schema.TaggedStruct('ConversationCleared', {})
export type ConversationCleared = typeof ConversationCleared.Type

/**
 * The conversation was rewound to the user message whose `checkpointUuid` this is: that message and
 * every item after it are no longer shown. A uuid no stored message carries changes nothing.
 */
export const ConversationRewound = Schema.TaggedStruct('ConversationRewound', {
  checkpointUuid: Schema.String
})
export type ConversationRewound = typeof ConversationRewound.Type

/**
 * Adds a {@link PluginItem} after the conversation's last item. `itemId` names the item across
 * restarts and must be unique among the run's items, so start it with the plugin's name
 * (`dia-thread-scripts:batch-1`); appending the same `itemId` again leaves the item at its first
 * position. A plugin appends it with `RunEvents.append`.
 */
export const PluginItemAdded = Schema.TaggedStruct('PluginItemAdded', {
  itemId: Schema.NonEmptyString,
  plugin: Schema.NonEmptyString,
  kind: Schema.NonEmptyString
})
export type PluginItemAdded = typeof PluginItemAdded.Type

/** Every event an agent's stream holds, in the provider-neutral shape the Host stores. Match on `_tag`. */
export const AgentEvent = Schema.Union([
  MessageUpdated,
  ReasoningUpdated,
  ToolCallStarted,
  ToolCallCompleted,
  SessionBound,
  AgentImported,
  AgentArchived,
  AgentUnarchived,
  ConversationCleared,
  ConversationRewound,
  PluginItemAdded
])
/** An event of an agent's stream; see {@link AgentEvent}. */
export type AgentEvent = typeof AgentEvent.Type

/** A message of an agent's conversation at `position`; `streaming` until its final update. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const MessageItem = Schema.TaggedStruct('MessageItem', {
  itemId: Schema.String,
  position: Schema.Int,
  streaming: Schema.Boolean,
  message: ConversationMessage,
  parentToolCallId: Schema.optional(Schema.String)
})
export type MessageItem = typeof MessageItem.Type

/** A span of extended-thinking text at `position`; `streaming` until its final update. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const ReasoningItem = Schema.TaggedStruct('ReasoningItem', {
  itemId: Schema.String,
  position: Schema.Int,
  streaming: Schema.Boolean,
  text: Schema.String,
  parentToolCallId: Schema.optional(Schema.String)
})
export type ReasoningItem = typeof ReasoningItem.Type

/** A tool call at `position`: `running` until its `ToolCallCompleted`, after which `input`, `output` and `isError` are present, and `imagePaths` when its result showed image files. `parentToolCallId` is the `Agent` tool call whose subagent produced this item; absent for the agent's own items. */
export const ToolCallItem = Schema.TaggedStruct('ToolCallItem', {
  itemId: Schema.String,
  position: Schema.Int,
  running: Schema.Boolean,
  toolName: Schema.String,
  input: Schema.optional(JsonRecord),
  output: Schema.optional(Schema.String),
  isError: Schema.optional(Schema.Boolean),
  imagePaths: Schema.optional(Schema.Array(Schema.String)),
  parentToolCallId: Schema.optional(Schema.String)
})
export type ToolCallItem = typeof ToolCallItem.Type

/**
 * A plugin's item at `position` of an agent's conversation: `plugin`'s view for `kind` draws it.
 * `itemId` is the plugin's own id for the item. The Host stores the strings and does not read them.
 */
export const PluginItem = Schema.TaggedStruct('PluginItem', {
  itemId: Schema.NonEmptyString,
  position: Schema.Int,
  plugin: Schema.NonEmptyString,
  kind: Schema.NonEmptyString
})
export type PluginItem = typeof PluginItem.Type

/** One rendered item of an agent's conversation. Items are ordered by `position`: 0-based, in the arrival order of each item's first event. Match on `_tag`. */
export const AgentItem = Schema.Union([MessageItem, ReasoningItem, ToolCallItem, PluginItem])
/** An item of an agent's conversation; see {@link AgentItem}. */
export type AgentItem = typeof AgentItem.Type
