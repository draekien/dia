# Dev server links

A thread links to each local server that a background command of its agent has printed (issue #500).

## Interface

`plugins/dia-agent-adapters/background-task.ts`

```ts
export const BackgroundTask = Schema.Struct({
  taskId: Schema.String,
  description: Schema.String,
  urls: Schema.optional(Schema.Array(Schema.String))
})
```

`urls`: the local `http(s)` URLs that the task's command has printed, one per origin, in the order first printed. Absent for a task that runs no command (a subagent); empty for a command that has printed none.

`plugins/dia-claude-code/task-urls.ts`

```ts
export interface TaskUrlEmitterOptions {
  readonly emit: (message: OutboundMessage) => Effect.Effect<void>
  readonly readOutput: (taskId: string) => Effect.Effect<Option.Option<string>>
}

export const makeTaskUrlEmitter: (
  options: TaskUrlEmitterOptions
) => Effect.Effect<(message: OutboundMessage) => Effect.Effect<void>, never, Scope.Scope>
```

The returned function replaces `emit`. Every message other than `BackgroundTasksChanged` passes through unchanged. `BackgroundTasksChanged` passes through with the URLs already known for each task; while the set holds a task whose `urls` field is present (an empty array included), the output of each such task is read every 2 seconds, and a new `BackgroundTasksChanged` is emitted when a URL appears. Polling ends with the scope.

`plugins/dia-claude-code/reducer.ts` gives a task whose SDK `task_type` is `local_bash` `urls: []`.

`plugins/dia-chat/dev-servers.tsx`

```ts
export function DevServerList({ tasks }: { tasks: ReadonlyArray<BackgroundTask> }): React.JSX.Element | null
export function DevServersRow({ paneId }: { readonly paneId: PaneId }): React.JSX.Element | null
```

`DevServerList` draws one `FactLine` labelled `Server` per distinct origin across `tasks`, with the URL as its `title` and a truncating anchor (`target="_blank" rel="noreferrer"`) whose text is `host:port` (the host alone on the default port). Electron main's `setWindowOpenHandler` opens it in the default browser. `DevServersRow` is a `RailRowsSlot` row: `{ id: 'dev-servers', order: 20, category: 'Dev servers', name: 'Dev servers' }`.

`.impeccable/design-full.md`, "Session rail" → "Cards from dia", gains: "Dev servers (hidden while no background command has printed a local URL): one line per origin, labelled `Server`, holding an underlined link whose text is `host:port` (the host alone on the default port), titled with the full URL; a click opens it in the default browser."

## URL rules

| Output line | Result |
| --- | --- |
| `Local: http://localhost:5173/` | `http://localhost:5173/` |
| `Local: \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/` | `http://localhost:5173/` |
| `Serving on http://0.0.0.0:8000/` or `http://[::]:8000/` | `http://localhost:8000/` |
| `listening on http://127.0.0.1:3000.` | `http://127.0.0.1:3000/` |
| `http://[::1]:4000` | `http://[::1]:4000/` |
| `ready [http://localhost:3000]` | `http://localhost:3000/` |
| `Network: http://192.168.1.5:5173/`, `https://api.example.com` | none |
| `http://localhost:5173/__devtools__/` after `http://localhost:5173/` | none (same origin) |

Terminal control sequences are removed with `node:util` `stripVTControlCharacters`. Only text up to the last newline is read, so a URL written in two chunks is not cut short.

## Session wiring

In `openClaudeCodeSession`, `emit` becomes `yield* makeTaskUrlEmitter({ emit: options.emit, readOutput })`. `readOutput` reads `queryRef` and calls `getTaskOutput(taskId)`, which `sdk.mjs` 0.3.311 defines and `sdk.d.ts` does not declare; the result is decoded with `Schema.Struct({ output: Schema.String })`. A missing query, missing method, refused request, request unanswered after 5 seconds or failed decode gives `Option.none()` and a debug log.

`openClaudeCodeSession` emits `BackgroundTasksChanged({ tasks: [] })` before it resolves the install, and `startQuery` emits it again before each replacement query. The SDK states that a consumer must reset the set whenever the CLI process starts. Without it, a thread reopened after dia restarts shows the links stored in `host.db` for processes that ended with dia. `session-rewind.test.ts` drops its assertion that no `BackgroundTasksChanged` precedes a rewind, and `reducer-display-rows.test.ts` expects `urls: []` on the `local_bash` task. In `session-queue.test.ts`, `openWith` empties `emitted` after `openClaudeCodeSession` returns, and the no-install rewind test expects `BackgroundTasksChanged({ tasks: [] })` before `RewindFailed`.

## Concurrency

The stream fiber and the polling fiber both change the task set. One `Semaphore` permit covers "change the set and emit", so a poll that finishes after `tasks: []` cannot emit the old set again. Output is read outside the permit; its URLs are merged only into tasks still in the set, matched by `taskId`.

## Design Rationale

**URLs on `BackgroundTask`** — a link's lifetime equals its task's lifetime, so the existing `BackgroundTasksChanged` → `PaneBackgroundTasksChanged` path removes it. No new event, RPC or `PROTOCOL_VERSION` bump.

**Output parsing, not port watching** — a database also listens on a port, and `t3code` (`apps/server/src/preview/PortScanner.ts`) cannot attribute an agent's listeners to a thread on Windows.

**Decorated `emit`** — the reducer stays synchronous, and the session gains one line of wiring. Reading, parsing, accumulating and polling are hidden in one module.

**Keep polling after a URL is found** — one command can start two servers (`concurrently`), and the second prints later. The last 8 KiB is all that can be read, so found URLs are accumulated.

## Rejected Alternatives

- Port watching: see above.
- A `PaneDevServersChanged` event: duplicates the task set's lifetime in a second state.
- Parsing in the renderer: the renderer has no access to task output.

## Known limits

- A server that prints no URL gets no link.
- A thread whose run fails to open after dia was killed keeps the stored links.
- After a `dia-runs` plugin reload, a visible thread keeps its links until its next session opens.
- A background command that prints a local URL it only requests gets a link while it runs.
- A URL pushed out of the last 8 KiB within 2 seconds of being printed is missed.
- Claude Code stops background commands after 30 minutes by default in SDK apps.

## Refinement Record

Round 1 (subagent, sonnet)

**Applied**
- *Correctness* - stale links outlive their session: reset at the top of `openClaudeCodeSession`.
- *Project rules* - design-full.md card list added.
- *Correctness* - two existing tests that assert the old behaviour named.
- *Wording* - polling condition.

**Checked**
- A PowerShell background command reports `task_type` `local_bash` (claude 2.1.356).

Round 2 (subagent, sonnet)

**Applied**
- *Correctness* - the reset changes five assertions in `session-queue.test.ts`.

**Rejected**
- *Correctness* - teardown event dropped on quit and `dia-runs` reload, and a late poll can overwrite it: the teardown step is removed. No success criterion needs it; an archived thread draws no rail and a reopened thread resets.

Round 3 (subagent, sonnet): clean.
