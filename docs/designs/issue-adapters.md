# Issue adapters

Lets a user browse a project's issues from any issue tracker, read one in dia, and attach it to a message. Scope: layer (three plugins and one shared schema, delivered in three stacked PRs). Every export carries a JSDoc that states its purpose and how to consume it; no inline comments (CLAUDE.md).

## Scope

In: `dia-issue-adapters` (registry, Issues right-panel tab, popover, `#` trigger); `dia-github-issues` (first adapter); a composer-trigger list slot in `dia-chat`; `IssueAttachment` in the `Attachment` union; an ADR and a glossary row. Out: filters, closed issues, creating or editing issues, a right panel for drafts, a second shipped adapter. PR 2 and PR 3 UI follows `DESIGN.md` and the Composer and Right panel sections of `.impeccable/design-full.md`; variant styles use `cva`; a change to those sections ships in the same PR.

## Success criteria

1. `#` in a thread composer lists open issues, newest first; `#41` and `#resume` filter.
2. The same in a draft composer.
3. Picking a row adds a chip and leaves the text unchanged.
4. An `IssueAttachment` reaches `backend.send` unchanged, and `toUserContent` output contains the snapshot text.
5. In a draft, clicking the chip or a row opens a popover with Attach.
6. In a thread, the Issues tab lists issues; clicking one shows its detail; Attach adds the chip.
7. `gh` missing, not signed in, or no `origin` remote gives a one-line message in the list.
8. A second adapter registers without changing `dia-issue-adapters`.
9. A turn saved before this change still decodes.

## Name and Purpose

`dia-issue-adapters` owns the registry, the issues UI and the `#` composer trigger. `dia-github-issues` is the first issue adapter and reads issues through `gh`. An issue adapter is any plugin that calls `register` on the registry. The snapshot a message carries, `IssueAttachment`, lives in `dia-agent-adapters` because the `Attachment` union lives there.

## Interface

### Dependency direction (no cycles)

```
dia-github-issues ──▶ dia-issue-adapters ──▶ dia-agent-adapters  (Attachment union, session.ts)
                                        ├──▶ dia-workspace       (WorkspaceKey, ProjectId, Project.directory)
                                        └──▶ dia-chat            (PanelsSlot, ComposerTriggersSlot)
dia-claude-code ──▶ dia-agent-adapters   (renders IssueAttachment in toUserContent)
```

`dia-github-issues` imports `IssueAdapter`, `IssueAdaptersKey`, `IssueRecord`, `IssueSummary`, `IssueListing`, `AdapterIssueLookup`, `AdapterFound` and `IssueUnavailable` from `dia-issue-adapters` only.

### dia-agent-adapters/attachment.ts (PR 1)

```ts
export const IssueComment = Schema.Struct({ author: Schema.String, body: Schema.String, at: Schema.Finite })

export const IssueAttachment = Schema.TaggedStruct('IssueAttachment', {
  adapter: Schema.String,          // registering plugin name, e.g. 'dia-github-issues'; labels the chip
  id: Schema.String,               // opaque to everything but the adapter
  key: Schema.String,              // what the user reads: '#412', 'ENG-12'
  title: Schema.String,
  url: Schema.String,
  labels: Schema.Array(Schema.String),
  body: Schema.String,
  comments: Schema.Array(IssueComment),
  truncated: Schema.Boolean        // true when the registry cut body or comments to its limits
})
export const Attachment = Schema.Union([ContentAttachment, PathAttachment, IssueAttachment])

export const issueAttachmentText: (attachment: IssueAttachment) => string
```

`issueAttachmentText` returns: a first line `Issue <key> <title> <url>`, a `Labels: a, b` line when labels exist, the body, then each comment as `<author>: <body>`, with blank lines between parts. It is the text an agent adapter sends; an agent adapter may render differently.

PR 1 also changes:
- `dia-agent-adapters/backend.ts`: delete the private `type Attachment = ContentAttachment | PathAttachment` (line 32) and import `Attachment` from `./session`, so `send` and `start` accept `IssueAttachment`.
- `dia-claude-code/attachments.ts`: `toUserContent` appends `issueAttachmentText(a)` for each `IssueAttachment`, after the path lines, separated by blank lines; `outsideDirectories` ignores it. A test pins that a message with only an `IssueAttachment` sends its text.
- `dia-claude-code/session.ts` `markMissing` (line 339): match `PathAttachment` only; `ContentAttachment` and `IssueAttachment` return unchanged. A test pins that an `IssueAttachment` passes through without a `stat`.
- `dia-chat/attachment-chips.tsx`: an `IssueAttachment` arm in both the composer chip (lines 90-107) and the compact queued chip (lines 185-201, whose `else` arm reads `.path`, `.kind` and `.missing`); `attachment-draft.ts` `attachmentLabel` (falls through to `attachment.path` and `attachment.kind`): an explicit arm. PR 3 draws the chip; PR 1 keeps the code compiling and labels it with `key` and `title`. `use-composer-attachments.ts:35` and `dia-claude-code/attachments.ts` `pathsOf` already guard on `'PathAttachment'` and need no change. `attachment-chips.test.tsx` and `queued-messages.test.tsx` gain an issue case.
- `dia-issue-adapters/plugin.json`: `exports: ['issue.ts', 'registry.ts', 'calls.ts']`, listed in `tsconfig.plugin-exports.json` and `tsconfig.web.json`; `dia-workspace/plugin.json` also exports `project.ts` so `calls.ts` can import `ProjectId`. `dia-github-issues` defines its own `GH_TIMEOUT = Duration.seconds(30)` and the `GH_PROMPT_DISABLED=1` environment, copied from `dia-pull-requests/gh.ts`, because that plugin exports nothing.
- In source, each field note in the code blocks of this spec is a JSDoc on the field, not a `//` comment.
- An ADR for the issue-adapter registry (following ADR-0086 and ADR-0061), its row in `docs/adr/README.md`, and an "Issue adapter" row in `docs/glossary.md`.

History: the run event log stores the `IssueAttachment` (`dia-run-events/recorder.ts` `userMessageOf` copies `message.attachments`; `PaneMessage.attachments` is `Schema.Array(Attachment)` in `dia-run-events/chat.ts`), so a chip renders after a reload without any adapter. A session restored from the Agent SDK transcript (`sessionMessagesToConversation`, which derives attachments only from image blocks) shows the sent text, not a chip. `dia-claude-code/transcript.ts` is unchanged; a test pins that a restored issue message decodes as a text-only user turn.

### dia-issue-adapters/issue.ts (PR 1)

```ts
export const IssueSummary = Schema.Struct({
  id: Schema.String, key: Schema.String, title: Schema.String,
  labels: Schema.Array(Schema.String), createdAt: Schema.Finite
})
export const IssueRecord = Schema.Struct({
  ...IssueSummary.fields, url: Schema.String, author: Schema.String,
  body: Schema.String, comments: Schema.Array(IssueComment)
})
export const IssueDetail = Schema.Struct({ ...IssueRecord.fields, truncated: Schema.Boolean })

export const Listed = Schema.TaggedStruct('Listed', { issues: Schema.Array(IssueSummary) })
export const IssueUnavailable = Schema.TaggedStruct('Unavailable', { message: Schema.String })
export const NotApplicable = Schema.TaggedStruct('NotApplicable', {})
export const Found = Schema.TaggedStruct('Found', { issue: IssueDetail })
export const AdapterFound = Schema.TaggedStruct('AdapterFound', { issue: IssueRecord })
export const IssueListing = Schema.Union([Listed, IssueUnavailable, NotApplicable])
export const IssueLookup = Schema.Union([Found, IssueUnavailable])
export const AdapterIssueLookup = Schema.Union([AdapterFound, IssueUnavailable])
export const AdapterListing = Schema.Struct({ adapter: Schema.String, label: Schema.String, listing: IssueListing })
export const ISSUE_SNAPSHOT_LIMITS = { bodyChars: 20_000, comments: 20, commentChars: 2_000 }

export interface IssueAdapter {
  readonly label: string
  readonly list: (directory: string) => Effect.Effect<IssueListing>
  readonly get: (directory: string, id: string) => Effect.Effect<AdapterIssueLookup>
}
```

Each schema also exports `type X = typeof X.Type`. `list` and `get` never fail: an adapter maps every failure to `Unavailable` with one line for the user, and a directory it does not serve to `NotApplicable` (list only). `list` returns open issues, newest first, at most 100. An adapter returns the full record and never sets `truncated`.

### dia-issue-adapters/registry.ts (PR 1)

```ts
export interface IssueAdapters {
  readonly register: (ctx: { readonly name: string }, adapter: IssueAdapter) => Effect.Effect<void, never, Scope.Scope>
  readonly follow: (directory: string) => Stream.Stream<ReadonlyArray<AdapterListing>>
  readonly refresh: (directory: string) => Effect.Effect<void>
  readonly get: (directory: string, adapter: string, id: string) => Effect.Effect<IssueLookup>
}
export const isIssueAdapters: (value: unknown) => value is IssueAdapters
export const IssueAdaptersKey = ServiceKey.make('issueAdapters', isIssueAdapters)
```

`register` follows ADR-0086 and reads only `ctx.name` from its first argument: the adapter id is `ctx.name`, a duplicate replaces with a warning, closing the scope removes it, and an adapter whose `list` or `get` is not a function registers nothing and logs an error naming `ctx.name`. The registry holds an `RcMap<directory, DirectoryFeed>` (`idleTimeToLive` 30 s) built in the plugin scope. A `DirectoryFeed` is acquired with `Effect.acquireRelease`: it creates a `SubscriptionRef<ReadonlyArray<AdapterListing>>` and forks a 60 s re-list loop in the feed's own scope. `follow(directory)` is `Stream.unwrap` over `RcMap.get(feeds, directory)` mapped to `SubscriptionRef.changes(feed.ref)`. The feed is released 30 s after the last subscriber's stream ends, which stops its loop, so concurrent subscribers for one directory share one read and none leaks. A registry change (`register` or scope close) and `refresh` re-list every live feed. The re-list loop also runs during the 30 s idle window (prototype result), so a directory with no subscriber costs at most one extra list before the feed is released. This differs from `FollowRunPullRequests` (`dia-pull-requests/pull-requests.ts:202-204`), which polls per subscriber and never frees its per-run state. A `Listed` listing is held for 60 s; an `Unavailable` listing is held for 10 s, so several subscribers do not each start `gh`; `NotApplicable` listings are omitted. `get` of an unregistered adapter returns `Unavailable` with `<adapter> is not loaded`. `get` applies `ISSUE_SNAPSHOT_LIMITS` to the adapter's `IssueRecord` (keeping the last comments) and sets `truncated`.

### RPCs (dia-issue-adapters/calls.ts, PR 1)

```ts
export const FollowProjectIssues = Rpc.make('FollowProjectIssues', {
  payload: { projectId: ProjectId }, success: Schema.Array(AdapterListing), stream: true })
export const RefreshProjectIssues = Rpc.make('RefreshProjectIssues', { payload: { projectId: ProjectId } })
export const GetProjectIssue = Rpc.make('GetProjectIssue', {
  payload: { projectId: ProjectId, adapter: Schema.String, id: Schema.String }, success: IssueLookup })
```

The Host resolves `projectId` to `Project.directory` from `WorkspaceKey.changes` and re-resolves on every change: `FollowProjectIssues` switches to the new directory's listings when the project's directory changes. An unknown `projectId` gives an empty listing stream and `Unavailable` with `project not found`.

### dia-github-issues (PR 1)

`host.ts` calls `whenProvided([IssueAdaptersKey], …register(ctx, githubIssues))`. Both operations first run `git -C <directory> remote get-url origin` and parse the host, owner and repository from `https://<host>/<owner>/<repo>`, `ssh://git@<host>/<owner>/<repo>` and `git@<host>:<owner>/<repo>` (a trailing `.git` is removed). A non-zero exit, an unparsable URL or a host other than `github.com` gives `NotApplicable` (list) or `Unavailable` (get); GitHub Enterprise hosts are `NotApplicable`. Both `gh` commands then pass `-R <owner>/<repo>` so the host check and `gh` name the same repository. `list` runs `gh issue list --state open --limit 100 --json number,title,labels,createdAt` with `cwd = directory`, sorts by `createdAt` descending and maps to `IssueSummary` with `id = String(number)`, `key = '#' + number`. `get` runs `gh issue view <id> --json number,title,labels,createdAt,url,author,body,comments` and maps to `IssueRecord`. `gh` runs with `GH_PROMPT_DISABLED=1` and the 30 s `GH_TIMEOUT` pattern from `dia-pull-requests/gh.ts`. The adapter decodes `gh`'s JSON with a private schema and maps a decode failure to `Unavailable('Unexpected GitHub CLI output')`. Field mapping: `labels` are objects, so `labels.map(l => l.name)`; `author` is `{ login }` or null, so `author?.login ?? 'unknown'`; `createdAt` is an ISO string, so `Date.parse(createdAt)`; each comment becomes `{ author: c.author?.login ?? 'unknown', body: c.body, at: Date.parse(c.createdAt) }`. The field names are valid for both commands (`gh issue list --help`, `gh issue view --help`); the object shapes are `gh`'s known output and are checked by the adapter's own tests with recorded output. Error mapping: `gh` not installed (spawn error) → `Unavailable('GitHub CLI not found')`; exit code 4 (authentication required, as `dia-pull-requests/gh.ts:27` handles it) → `Unavailable('Not signed in to GitHub. Run gh auth login')`; timeout or other non-zero exit → `Unavailable` with the first stderr line. The adapter never matches `gh` stderr text to detect a missing remote.

### dia-chat composer triggers (PR 3)

```ts
export interface ComposerScope { readonly projectId: ProjectId }
export type DraftResolution =
  | { readonly _tag: 'Resolved'; readonly attachment: Attachment }
  | { readonly _tag: 'ResolveFailed'; readonly reason: string }
export interface CompletionItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly resolve: () => Effect.Effect<DraftResolution>
}
export interface TriggerMenuProps {
  readonly query: string
  readonly scope: ComposerScope
  readonly onItems: (result: { readonly items: ReadonlyArray<CompletionItem>; readonly loading: boolean; readonly message?: string }) => void
}
export interface ComposerTrigger {
  readonly id: string
  readonly order: number
  readonly trigger: string
  readonly isNameChar?: (char: string) => boolean
  readonly component: ComponentType<TriggerMenuProps>
}
export const ComposerTriggersSlot = ListSlot.make<ComposerTrigger>('chat.composerTriggers')
```

`dia-chat/renderer.ts` declares the slot with `declareList(ctx, ComposerTriggersSlot)`; `slots.ts` is already in `dia-chat`'s manifest `exports`. `DraftResolution` is never encoded, so it is a plain TypeScript union.

`useComposerCompletion` gains `scope: ComposerScope | null` and reads `useList(ComposerTriggersSlot)`. For each entry it finds the token with `activeTriggerToken(text, caret, { char: entry.trigger, isNameChar: entry.isNameChar ?? /[\w-]/ })` (`slash-command-filter.ts:30`), so the trigger character must be at the start of the input or after whitespace: `C#`, `a#b` and `https://x/#anchor` never open a menu, and a bare `#` opens it as bare `/` and `@` do. It mounts only the `component` of the entry whose token is active, so at most one trigger subscription exists and the number of hooks never varies with the list. The hook renders a generic `TriggerListbox` (in `dia-chat`, modelled on `PathMenu`) for the open trigger, and renders the trigger's `component` beside it as a data source: `<trigger.component query scope onItems={setTriggerItems} />`, where `setTriggerItems` is a `useState` setter with a stable identity. The component calls `onItems` from one `useEffect` whose dependencies are `[query, scope.projectId, <its own atom value>]` and never lists `onItems` or a derived array. The hook clears `triggerItems`, `triggerHighlight` and `triggerDismissed` whenever the active entry id or the token's `start` changes. The menu is closed while `items` is empty and `loading` is false, so Enter and Tab keep their send and newline meaning when nothing can be chosen. `isTriggerMenuOpen = triggerToken !== null && !isMenuOpen && !isPathMenuOpen && !triggerDismissed`; `onKeyDown` handles the `/` menu, then the `@` menu, then the trigger menu; `aria-expanded` is true when any of the three is open, and `aria-controls` and `aria-activedescendant` name the open one (`composerTriggerListboxId(listId)`). `activeMentionToken` is unchanged. Tests: typing `#4` renders at most twice per atom update; changing the token resets the highlight; `@src#1` stays a path token; `C#` opens nothing. `scope` comes from `tabOf(workspace, paneId)` (`dia-workspace/queries.ts`, exported through `workspace.ts`) in `pane.tsx`, and from `{ projectId: target.projectId }` in `new-thread-page.tsx`; `scope` is `null` when no project is known, and trigger menus stay closed. `/` and `@` keep their built-in handling and win on conflict. Choosing an item removes the token and adds a `Pending{key, name}` entry to the attachment draft, then runs `resolve()` through the composer's renderer runtime (`Effect.runPromise` with a `catchCause` that maps any cause to `ResolveFailed`). A result is applied only while an entry with that `key` is still `Pending`; removing the chip or unmounting the pane interrupts the fiber. `Resolved` makes the entry `Ready{attachment}`; `ResolveFailed` makes it the existing `Rejected{key, name, reason}` with a retry action. `DraftAttachment` gains `Pending`; send is disabled while any entry is `Pending`; `readyAttachments` is unchanged. Draft attachments are not stored with a draft (ADR-0083), so a `Pending` entry is lost when the page unmounts, as every chip is.

### Renderer (PR 2 and PR 3)

`dia-issue-adapters` renderer entry: (PR 2) `addEntry(ctx, PanelsSlot, { id: 'issues', order, title: 'Issues', component })`; the component receives `{ paneId }`, resolves the pane's `projectId` with `useIssuesProject(paneId)` (reads `ui.workspace` through `useServiceAtom(WorkspaceUiKey, …)`, returns `tabOf(workspace, paneId)`'s `project.projectId` or `null`), follows `FollowProjectIssues` through an atom that the `#` trigger component reads too, so the panel and the composer share one stream, shows one section per adapter (`Unavailable` as a one-line row, `Listed` as rows), a detail view with Back and Attach, and an `IssuePopover` for a given `IssueAttachment`. (PR 3) `addEntry(ctx, ComposerTriggersSlot, { id: 'issues', order: 0, trigger: '#', component })`; each item's `resolve` calls `GetProjectIssue` and builds the `IssueAttachment`. `component` reports items whose `key`, with its leading `#` removed, starts with the query (`41` matches `#412`), or whose title or label words contain the query, case-insensitively.

## Key Data Structures

`IssueAttachment` crosses the `dia-runs` RPC payloads (`SendMessage`, `EditQueuedMessage`, `CreateTab.firstMessage`), the queue snapshot (`dia-agent-adapters/message-queue.ts`), the event log (`dia-run-events/chat.ts`), the backend contract and the composer. Invariants: `truncated` is true iff the registry cut the snapshot; `adapter` names the plugin that produced it and only labels the chip; `id` is never parsed outside the adapter. A build without `IssueAttachment` cannot decode a stored queue snapshot or event log that holds one (accepted; recorded in the ADR); a build with it decodes every older record, because the existing tags still match.

## Internal Decomposition

- **schemas** (`issue.ts`, `attachment.ts`): what crosses plugin boundaries.
- **registry** (`registry.ts`): owns adapters, the per-directory cache, listings fan-in and snapshot clipping.
- **calls + host** (`calls.ts`, `host.ts`): resolves `ProjectId` to a directory and serves the RPCs.
- **github adapter** (`dia-github-issues/gh.ts`, `host.ts`): owns every fact about `git` remotes and `gh`.
- **renderer** (`renderer.ts`, `issues-panel.tsx`, `issue-popover.tsx`, `issue-trigger.ts`): owns what the user sees.

## Design Rationale

**Snapshot in the attachment** — the message the agent receives equals what the user read in the popover, and the event log keeps a chip-renderable record without calling any adapter, so it works after a reload and with the adapter unloaded.

**Adapters never fail** — `Unavailable` and `NotApplicable` are values, so the registry and UI need no error branches per adapter and one broken adapter cannot hide another's issues.

**`id` opaque, `key` for display** — Linear or Jira keys are not integers; only the adapter interprets `id`.

**Registry caches and clips** — `gh` is a process spawn per list; a 60 s cache plus `refresh` keeps the picker instant while the user types. The registry applies the snapshot limits once so no adapter re-implements them.

**Schema beside the closed union** — `Attachment` must name `IssueAttachment`, so the schema lives in `dia-agent-adapters`; `dia-issue-adapters` imports it, keeping the graph acyclic. A second non-file kind would justify an open `ReferenceAttachment`; until then `IssueAttachment` is the only kind.

## Rejected Alternatives

**Expand the chip to text at send time** — rejected by the user: the transcript would show the body, not a chip.

**Reference-only attachment (id + adapter)** — the agent needs the text; a reference needs an adapter call at send and at every transcript render.

**Generic `TextAttachment{label, url, text}`** — the popover needs labels and comments as data, not one text blob.

**A `#` handler inside `useComposerCompletion`** — hard-codes issues into dia-chat; a second trigger would repeat it.

**Require a minimum query length for `#`** — offered at the gate and declined: a bare `#` opens the picker, as bare `/` and `@` do.

## Refinement Record

Round 1 (sonnet subagent, adjudicated against the code)

**Applied**
- B1 *Correctness* — the transcript chip claim held only for the event log; SDK-restored sessions show text. Rationale and PR 1 test added (verified transcript.ts:42-51, 112-127).
- B2 *Correctness* — `AdapterListing` is now a schema.
- B3 *Correctness* — `IssueAdaptersKey` now has `isIssueAdapters`.
- B4 *Project rules* — tagged structs are named exports (`.make` available).
- B5 *Correctness* — `backend.ts:32` private `Attachment` removed; the `_tag` match sites listed (verified).
- M1 *Correctness* — `DraftAttachment` gains `Pending`; failures use existing `Rejected` (verified attachment-draft.ts:13-20).
- M2 *Information Hiding* — the registry clips; adapters return `IssueRecord` without `truncated`; limits live in `dia-issue-adapters`.
- M3 *Strategic Programming* — rationale states the closed union and the condition for `ReferenceAttachment`; generic `TextAttachment` recorded as rejected.
- M4 *Define Errors Out of Existence* — `toUserContent` arm and test specified.
- M5 *Correctness* — `ComposerScope`, and the pane to project lookup, specified.
- M6 *Law of Demeter* — remote detection uses `git remote get-url origin`, not `gh` stderr; `GH_PROMPT_DISABLED=1` added.
- M7 *Correctness* — limits cut to 20 comments and 2,000 characters each; downgrade behaviour recorded.
- m1 ADR and glossary row are part of PR 1 scope. m2 dependency box corrected. m3 `resolve` returns an `Effect`. m4 shape validation in `register`. m5 `Unavailable` is not cached (replaced in round 2 by a 10 s hold). m6 refresh wording removed.

Correction to round 1: the pane-to-project lookup is not shown by `pane.tsx:682-690` (that is the completion call, passing a worktree `cwd`); it is `tabOf` in `dia-workspace/queries.ts:13`.

Round 2 (sonnet subagent, adjudicated against the code)

**Applied**
- B1 *Correctness* — `session.ts:339` `markMissing` reads `attachment.path` for every non-content tag; PR 1 list and test added (verified). Explicit `IssueAttachment` arms named for `attachmentLabel` and the chips.
- B2 *Correctness* — `ComposerTrigger` gains `order` (`ListEntryFields` requires `id` and `order`, `list-slot.ts:8-12`, verified).
- B3 *Correctness* — one `useItems` hook per trigger would vary the hook count as plugins add entries; replaced by a `component` mounted only for the active trigger, reporting through `onItems`.
- B4 *Correctness* — `dia-chat/renderer.ts` declares the slot with `declareList`.
- M1 *Correctness* — the lookup is `tabOf` and `useIssuesProject(paneId)`, stated once.
- M2 *Correctness* — the list of places that carry an `Attachment` is complete (`message-queue.ts`, `dia-runs` payloads, `CreateTab.firstMessage`, event log); drafts do not store attachments (ADR-0083).
- M3 *Correctness* — `follow` specified with shared reads and a 60 s re-list; `Unavailable` held 10 s (replaced in round 3 by the `RcMap` design).
- M4 *Project rules* — `plugin.json` `exports` for `dia-issue-adapters`; `GH_TIMEOUT` is copied, not imported.
- m1 field notes are JSDoc in source. m2 `DraftResolution` is a plain TypeScript union. m3 `AdapterIssueLookup` and `AdapterFound` replace the near-duplicate names. m4 `register` reads only `ctx.name`. m6 `FollowProjectIssues` re-resolves the directory on every workspace change.

Round 3 (sonnet subagent, adjudicated against the code; `RcMap` with `idleTimeToLive` verified in `node_modules/effect/src/RcMap.ts`)

**Applied**
- B1 *Correctness* — the `onItems` design had no renderer and could loop; `TriggerListbox` draws, the trigger's `component` is a data source with stable setter and explicit effect dependencies, and state resets on token change (verified: `PathMenu` and `SlashCommandMenu` are presentational, composer-completion.tsx:167-189).
- B2 *Correctness* — `#` reuses `activeTriggerToken` with `isNameChar` (verified slash-command-filter.ts:30-43); the menu stays closed when nothing can be chosen.
- M1 — precedence and ARIA for a third menu specified.
- M2 — `follow` uses an `RcMap` of feeds with `idleTimeToLive` 30 s; differences from `FollowRunPullRequests` stated. A prototype showed two subscribers sharing one feed, release after the idle window, a stopped re-list loop, and a fresh feed for a later subscriber.
- M3 — both chip sites named, two no-change sites named, two tests named.
- M4 — `resolve` runs through the renderer runtime; a result is applied only to a still-`Pending` entry; removal and unmount interrupt.
- M5 — `gh` field shapes and the decode-failure mapping stated; exit code 4 cited to `dia-pull-requests/gh.ts:27`.
- m1 Scope and Success criteria sections added. m2 UI pointer to `.impeccable/design-full.md` and `cva` added. m4 filter wording. m5 remote parsing and `-R <owner>/<repo>`.

**Rejected**
- m3 *Deep modules* — collapse `IssueRecord`, `IssueDetail` and the lookups into one type. Rejected: `truncated` is owned by the registry and an adapter must not be able to set it, so the adapter-facing record and the consumer-facing detail differ by a field with a different owner; the two lookups differ in the same way.

**Escalated** (all accepted by the user at the gate)
- A thread restored from the Agent SDK transcript shows the issue as text, not a chip. Constraint: the SDK transcript stores only the sent text and image blocks.
- A build before this change cannot decode a stored queue snapshot or event log that holds an `IssueAttachment`. The ADR records this.
- A bare `#` at the start of a message opens the picker when open issues exist, so Enter right after `#` picks the first one. `/` and `@` behave the same way.
