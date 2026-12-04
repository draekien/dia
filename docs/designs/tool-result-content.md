# Design: content-block results for dia tools (PR 1 of #295)

Scope: type scope. `DiaToolResult` in `src/host/session/dia-tools.ts`, its MCP mapping in
`plugins/dia-tools/mcp-server.ts`, and every producer and test that builds or reads one.

## Problem

`DiaToolResult` is `{ text: string, isError: boolean }`. `toMcpResult`
(`plugins/dia-tools/mcp-server.ts:15`) sends it as one MCP text block. A tool cannot return an
image (PR 3's `html_preview` returns a PNG) or a resource link. Producers build the result in
five places: local `result(text, isError)` helpers in `dia-pull-requests/tool.ts:8` and
`dia-run-messaging/messaging.ts:25`, a local `text` helper in `src/host/session/dia-tools.ts:57`,
and object literals in `dia-creator/plugin-tools.ts` and `dia-example/host.ts`.

## Interface (exported from `src/host/session/dia-tools.ts`, re-exported by `@dia/plugin`)

These are plain interfaces with no schema: no value of these types is decoded or encoded. Plugin
code produces a `DiaToolResult` and only `toMcpResult` reads it. The blocks are discriminated by
`type`, the MCP field name, not `_tag`.

```ts
/** A text block of a tool result. Build a one-block result with {@link toolText} or {@link toolError}. */
export interface ToolText {
  readonly type: 'text'
  readonly text: string
}

/**
 * An image block of a tool result; the agent sees the image. Build it with {@link toolImage}
 * from the image's bytes rather than as a literal: `toolImage` base64-encodes them into `data`.
 */
export interface ToolImage {
  readonly type: 'image'
  readonly mimeType: ToolImageType
  readonly data: string
}

/** The image formats a {@link ToolImage} may hold. */
export type ToolImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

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
 * What a DiaTool call returns to the agent: at least one content block, in the order the agent
 * reads them. `isError` tells the agent the call did not do what it asked.
 */
export interface DiaToolResult {
  readonly content: readonly [ToolContent, ...ReadonlyArray<ToolContent>]
  readonly isError: boolean
}

/** A successful result holding one text block with `text`. */
export const toolText = (text: string): DiaToolResult

/** A failed result holding one text block with `text`, which tells the agent why. */
export const toolError = (text: string): DiaToolResult

/** An image block holding `bytes` as base64, for a result's `content`. */
export const toolImage = (bytes: Uint8Array, mimeType: ToolImageType): ToolImage
```

A result with several blocks is an object literal:
`{ content: [{ type: 'text', text: 'Rendered 720×612 px.' }, toolImage(png, 'image/png')], isError: false }`.

The block shapes are assignable to the MCP SDK 1.32.2 content types (`TextContentSchema`,
`ImageContentSchema`, `ResourceLinkSchema` in `@modelcontextprotocol/sdk/dist/esm/types.js`), and
`CallToolResult.content` is an array of them, so `toMcpResult` copies `content` into the result
as `[...result.content]`.

What the model receives for a `resource_link` block is unverified: the Claude Code MCP docs
describe image blocks only (code.claude.com/docs/en/mcp, "Images in tool results").

## Changes

| File | Change |
| --- | --- |
| `src/host/session/dia-tools.ts` | New types and constructors above; `toolImage` encodes with `Base64.encode` from `effect/encoding`, as `plugins/dia-chat/use-composer-attachments.ts:86` does; the local `text` helper is replaced by `toolText`/`toolError`. |
| `src/host/plugin-api.ts` | Add to the existing `./session/dia-tools` export block: `ToolContent`, `ToolText`, `ToolImage`, `ToolImageType`, `ToolResourceLink`, `toolText`, `toolError`, `toolImage`. |
| `plugins/dia-tools/mcp-server.ts` | `toMcpResult` sends `content: [...result.content]`; `refused` is deleted and its call sites use `toolError`. |
| `plugins/dia-pull-requests/tool.ts`, `plugins/dia-run-messaging/messaging.ts` | Local `result` helper deleted; use `toolText`/`toolError`. |
| `plugins/dia-creator/plugin-tools.ts`, `plugins/dia-example/host.ts` | Literals replaced by `toolText`/`toolError`. |
| `plugins/dia-tools/{dia-mcp,host,http-server}.test.ts`, `plugins/dia-runs/run-tools.test.ts`, `plugins/dia-creator/plugin-tools.test.ts`, `plugins/dia-pull-requests/tool.test.ts`, `plugins/dia-run-messaging/messaging.test.ts`, `src/host/session/dia-tools.test.ts` | Build results with `toolText`/`toolError`; assert on the whole result (`toEqual(toolText('Linked owner/repo#1.'))`). A substring check joins the result's text blocks with `textOf` in `src/host/session/dia-tools.test.ts` and reads `expect(textOf(result)).toContain('boom')`. |
| `src/shared/plugin/manifest.ts`, every `plugins/*/plugin.json` | `PLUGIN_API_VERSION` `0.0.47` → `0.0.48`; each bundled manifest's `api` matches. |
| `docs/adr/NNNN-*.md`, `docs/adr/README.md` | The ADR of the #295 stack (capture in main, content-block results); amends ADR-0021 and ADR-0075. |

## Behaviour

No change: every existing tool returns the same single text block and `isError` through MCP.
The `DiaToolResult` shape that `@dia/plugin` exports changes, so `PLUGIN_API_VERSION` is bumped
(`src/shared/plugin/manifest.ts:16-21`): a plugin declaring an older version is refused rather than
run with a result `toMcpResult` cannot read.
`DiaToolResult` is not in `DiaRpcs` (`src/shared/ipc/rpc.ts`), so `PROTOCOL_VERSION` is unchanged.

## Tests

- `plugins/dia-tools/http-server.test.ts`, through its real MCP client: a tool returning
  `toolText('x')` yields `content: [{ type: 'text', text: 'x' }]` and no `isError`; a tool
  returning a text block then `toolImage(bytes, 'image/png')` yields both blocks in that order
  with the image's `data` equal to the base64 of `bytes`; `toolError` yields `isError: true`.
- `src/host/session/dia-tools.test.ts`: `toolImage` encodes bytes `[1, 2, 3]` as `AQID`.
- Existing tool tests pass after migration.

## Logging

The `Dia tool call returned` log in `callTool` adds `blocks: result.content.map((block) => block.type)`.
`toolText`, `toolError` and `toolImage` are pure and do not log.

## Refinement Record

| Round | Finding | Tag | Outcome |
| --- | --- | --- | --- |
| 1 | Test files that build `{ text, isError }` were not listed | major | applied: listed in Changes |
| 1 | `docs/designs/dia-tools.md` and `claude-code-adapter.md` show the old shape | major | rejected: `dia-tools.md` names `DiaToolResult` without its fields; `claude-code-adapter.md` is a historical design whose `run(input: Record<string, string>)` is already superseded by ADR-0075 |
| 1 | Interfaces without schema vs the schema-derivation rule | major | applied: rationale stated |
| 1 | Export JSDoc must say how to consume | major | applied |
| 1 | `ToolImage.data` accepts invalid base64 (Define Errors Out of Existence) | major | applied: `toolImage(bytes, mimeType)` constructor |
| 1 | Name the MCP test file; test block order | minor | applied |
| 1 | Logging wording | minor | applied |
| 1 | `refused` duplicates `toolError` | minor | applied |
| 2 | "`data` is always valid base64" overstates: a literal bypasses `toolImage`; encoder unnamed | major | applied: JSDoc says build with `toolImage`; encoder named |
| 2 | `PROTOCOL_VERSION` claim unsourced | minor | applied |
| 2 | Log image byte count | major (minor if declined) | rejected: no caller needs it in PR 1; pure constructors do not log, stated |
| 2 | `ToolResourceLink` JSDoc omits the unverified model handling | minor | applied |
| 2 | `ToolResourceLink` fields unvalidated | minor | applied: stated in JSDoc |
| 3 | No `PLUGIN_API_VERSION` bump for a changed `@dia/plugin` export | major | applied |
| 3 | `plugin-api.ts` row should name the existing export block | minor | applied |
