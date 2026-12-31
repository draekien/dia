import { type Effect, Schema } from 'effect'
import { Base64 } from 'effect/encoding'

/**
 * Who a dia tool call comes from. A run that dia started has `runId` and `project` (the run's
 * source directory); an agent outside dia has neither. `labels` and `context` are what the caller
 * that started the run supplied (empty and undefined for a tab); `context` reaches every tool
 * handler unchanged.
 */
export const ToolScope = Schema.Struct({
  runId: Schema.optionalKey(Schema.String),
  project: Schema.optionalKey(Schema.String),
  labels: Schema.Array(Schema.String),
  context: Schema.Unknown
})
export type ToolScope = typeof ToolScope.Type

/** True for the scope of a run dia started; false for an agent outside dia. */
export const isRunScope = (scope: ToolScope): boolean => scope.runId !== undefined

/** The input schema a {@link DiaTool} may declare: a struct that decodes with no services. */
export type ToolInput = Schema.Top & { readonly DecodingServices: never }

/** A text block of a tool result. Build a one-block result with {@link toolText} or {@link toolError}. */
export interface ToolText {
  readonly type: 'text'
  readonly text: string
}

/** The image formats a {@link ToolImage} may hold. */
export type ToolImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/**
 * An image block of a tool result; the agent sees the image. Build it with {@link toolImage}
 * from the image's bytes rather than as a literal: `toolImage` base64-encodes them into `data`.
 */
export interface ToolImage {
  readonly type: 'image'
  readonly mimeType: ToolImageType
  readonly data: string
}

/**
 * A link to a resource the agent can read by `uri`; `name` labels it, `mimeType` and
 * `description` tell the agent what it holds. What the model receives for a link is unverified.
 * The fields are not validated.
 */
export interface ToolResourceLink {
  readonly type: 'resource_link'
  readonly uri: string
  readonly name: string
  readonly mimeType?: string
  readonly description?: string
}

/** One block of a {@link DiaToolResult}. Branch on `type`. */
export type ToolContent = ToolText | ToolImage | ToolResourceLink

/**
 * What a {@link DiaTool} call returns to the agent: at least one content block, in the order the
 * agent reads them. `isError` tells the agent the call did not do what it asked. Build a one-block
 * result with {@link toolText} or {@link toolError}, and an image block with {@link toolImage}.
 */
export interface DiaToolResult {
  readonly content: readonly [ToolContent, ...ReadonlyArray<ToolContent>]
  readonly isError: boolean
}

/** A successful result holding one text block with `text`. */
export const toolText = (text: string): DiaToolResult => ({
  content: [{ type: 'text', text }],
  isError: false
})

/** A failed result holding one text block with `text`, which tells the agent why. */
export const toolError = (text: string): DiaToolResult => ({
  content: [{ type: 'text', text }],
  isError: true
})

/** An image block holding `bytes` as base64, for a result's `content`. */
export const toolImage = (bytes: Uint8Array, mimeType: ToolImageType): ToolImage => ({
  type: 'image',
  mimeType,
  data: Base64.encode(bytes)
})

/**
 * A tool dia offers agents. `name` is unqualified (`plugin_reload`); agents see it as
 * `mcp__dia__<name>`. `input` is a `Schema.Struct` whose JSON Schema is the tool's input schema;
 * `run` receives the decoded input and the {@link ToolScope} of the caller, and is called only for
 * an input that decodes. Build one with {@link diaTool} so `run`'s input is inferred.
 */
export interface DiaTool<S extends ToolInput = ToolInput> {
  readonly name: string
  readonly description: string
  readonly input: S
  run(input: S['Type'], scope: ToolScope): Effect.Effect<DiaToolResult>
}

/** Returns `tool` unchanged; call it so TypeScript infers `run`'s input from `tool.input`. */
export const diaTool = <S extends ToolInput>(tool: DiaTool<S>): DiaTool<S> => tool
