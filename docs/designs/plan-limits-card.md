# Plan limits card

> Superseded in part by `docs/designs/session-rail-tray-cards.md` and ADR-0109: `RailRowsSlot` replaces `RailCardsSlot`, and the rail draws one card per row category.

A session rail card that shows how much of the account's plan limits the thread's agent adapter has used: the session (5-hour) window, the weekly window for all models, and each per-model weekly window. Scope: module (one optional adapter capability, its Claude Code implementation, two plugin RPCs, one rail card).

## Success criteria

1. For a Claude Code thread signed in with a subscription, the card shows a Session row and a Weekly row, each with a percentage and a reset time equal to the `five_hour` and `seven_day` windows of `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` (app run).
2. Each `model_scoped` row gets its own row labelled `Weekly, <display_name>` (test).
3. With `rate_limits_available: false`, a failed read and no earlier reading, or an adapter without `planUsage`, the card body renders nothing, so the rail hides the card (tests). `FollowPlanUsage` for an unregistered adapter emits `NoPlanLimits` (test).
4. A `rate_limit_event` whose `unifiedWindows.seven_day.utilization` is `0.8` changes the Weekly row to 80 % without another usage call (test).
5. A turn end (any `result` message) starts one read; a second one within 60 s of the last read start starts none (test with `TestClock`).
6. The card's refresh button starts a read whatever the time since the last one (test, app run).
7. When the `Query` has no `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` method, the reading comes from `rate_limit_event`s only and nothing throws (test).

## User journey

1. The user is in a thread and wants to know how much plan usage remains before starting a large task.
2. They open Session details (`Ctrl+Shift+B` or the header button).
3. The **Plan limits** card shows `Session 41%`, `Resets 3:30 pm` and `Weekly, all models 72%`, `Resets Thu 3:00 am`. The user decides whether to start now without running `/usage` elsewhere.
4. If the reading looks old (the card shows `Read 2:14 pm`), they press the card's refresh button.

## Interface

### `plugins/dia-agent-adapters/plan-usage.ts` (new; added to the plugin's `plugin.json` `exports`)

```ts
/** A share of a plan limit used, from 0 to 100. */
export const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

/** One plan limit window: `usedPercent` of it is used; it resets at `resetsAt`, or null when the agent did not say. */
export const PlanWindow = Schema.Struct({
  usedPercent: Percent,
  resetsAt: Schema.NullOr(Schema.DateTimeUtcFromString)
})
export type PlanWindow = typeof PlanWindow.Type

/** A weekly window that counts only model `model`, labelled as the agent labels it (e.g. `Fable`). */
export const ModelPlanWindow = Schema.Struct({ ...PlanWindow.fields, model: Schema.NonEmptyString })
export type ModelPlanWindow = typeof ModelPlanWindow.Type

/** The adapter has no plan limits to show: none read yet, the sign-in has none, or every read failed. */
export const NoPlanLimits = Schema.TaggedStruct('NoPlanLimits', {})

/**
 * The latest plan limits: the session window, the weekly window for all models, and each
 * per-model weekly window, any of which may be absent but not all. `readAt` is when a read last
 * succeeded or an event last changed a window; `refreshing` is whether a read is running.
 */
export const PlanLimits = Schema.TaggedStruct('PlanLimits', {
  session: Schema.NullOr(PlanWindow),
  weekly: Schema.NullOr(PlanWindow),
  models: Schema.Array(ModelPlanWindow),
  readAt: Schema.DateTimeUtcFromString,
  refreshing: Schema.Boolean
})

/** An adapter's plan usage for the account it is signed in with; match on `_tag`. */
export const PlanUsage = Schema.Union([NoPlanLimits, PlanLimits])
export type PlanUsage = typeof PlanUsage.Type

/** An adapter's plan usage reading; see {@link AgentBackend.planUsage}. */
export interface PlanUsageSource {
  /**
   * The reading now, then every change. Each subscription starts a read when none started in
   * the last {@link PLAN_USAGE_MIN_INTERVAL}.
   */
  readonly changes: () => Stream.Stream<PlanUsage>
  /** Starts a read now, or joins the one running; completes when it ends, whatever its outcome. */
  readonly refresh: () => Effect.Effect<void>
}

/** The shortest time between two reads that a subscription or a turn end starts. */
export const PLAN_USAGE_MIN_INTERVAL = Duration.seconds(60)
```

`PlanLimits` with `session: null`, `weekly: null` and `models: []` is never produced: a reading with no window is `NoPlanLimits`. Two `models` entries with the same `model` are never produced: the mapper replaces by `model`.

### `AgentBackend` (in `plugins/dia-agent-adapters/backend.ts`)

```ts
/** The signed-in account's plan usage; absent when the adapter cannot report one. */
readonly planUsage?: PlanUsageSource
```

`agentBackendProblems` checks it only when present, as it does `discoverSessions`: `"agentBackend.planUsage.changes" is not a function` / `"agentBackend.planUsage.refresh" is not a function`. `unavailableBackend` has no `planUsage`.

### RPCs (`plugins/dia-agent-adapters/calls.ts`), served by `dia-agent-adapters/host.ts`

```ts
/** Plan usage of adapter `adapter` now and after each change; `NoPlanLimits` while it is not registered or reports none. */
export const FollowPlanUsage = Rpc.make('FollowPlanUsage', { payload: { adapter }, success: PlanUsage, stream: true })
/** Re-reads the plan usage of adapter `adapter`; completes when the read ends. Does nothing for an adapter without one. */
export const RefreshPlanUsage = Rpc.make('RefreshPlanUsage', { payload: { adapter } })
```

The registry does not cache plan usage. `FollowPlanUsage` resolves the backend per subscription: `SubscriptionRef.changes(registrations)` → `Stream.map(get(id))` → `Stream.changes` (registrations compared by reference) → `Stream.switchMap(registration => registration?.adapter.backend.planUsage?.changes() ?? Stream.make(NoPlanLimits.make({})))`. A re-registration switches to the new backend's stream. No read starts until a card subscribes.

### Rail card (`plugins/dia-cost`)

- `plugins/dia-cost/plan-limits-card.tsx`:
  - `makePlanUsageAtoms()` → `Atom.family((adapter: string) => Atom.make(followHost('dia-agent-adapters', FollowPlanUsage, { adapter })))`. The target is the plugin that serves the RPC, as `callHost('dia-runs', OpenRunInTab, …)` in `plugins/dia-creator/renderer.ts:47`; `followHost(ctx, …)` would call `dia-cost`'s own host. Every pane of one adapter reads one atom, so one RPC stream per adapter is open. The atom is not `keepAlive`: hiding the rail closes the stream, and showing it again resubscribes (bounded by the 60 s throttle).
  - `refreshPlanUsage(adapter: string): void`, built in `setup`: runs `callHost('dia-agent-adapters', RefreshPlanUsage, { adapter })` with `Effect.runFork`, logging a warning on failure.
  - `PlanLimitsCard({ paneId, planUsageAtoms, refresh: (adapter: string) => void })`: reads the workspace with `useWorkspace()`, then `Result.getOrUndefined(tabOf(workspace, paneId))?.tab.config.backend` (as `plugins/dia-chat/subagents-panel.tsx:395`). Reads the atom as `useRunUsage` does (`AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined`). Renders nothing while the workspace has not loaded, the pane has no tab, the atom has no value or failed, or the value is `NoPlanLimits`.
  - For `PlanLimits`, one row per present window, in the order Session, Weekly, then `models` as given:

    ```
    Session                        41%
    [meter ▓▓▓▓░░░░░░]
    Resets 3:30 pm
    Weekly, all models             72%
    [meter ▓▓▓▓▓▓▓░░░]
    Resets Thu 3:00 am
    Weekly, Fable                   0%
    [meter ░░░░░░░░░░]
    Resets Thu 3:00 am
    Read 2:14 pm                   [↻]
    ```

    Reset and read times use `formatResetTime(DateTime.toEpochMillis(time), nowMs)` from `@dia/renderer-plugin`, where `nowMs` is `useNow(Duration.minutes(1))` from `@dia/renderer-plugin` (time on the same local day, weekday and time otherwise). A window with `resetsAt: null` shows no reset text. Each meter uses the `role="meter"` markup of `plugins/dia-chat/context-card.tsx` and the colour `fractionColor(usedPercent / 100)`. The footer's icon button, labelled `Refresh plan limits`, calls `refresh(adapter)` (the `RefreshPlanUsage` call); while `refreshing` it is disabled and its icon spins (off under reduced motion). Disabling is for display only: a second request joins the running read in `requestRead`, which is where the one-read guarantee is tested.
- `plugins/dia-chat/context-meter.ts` gains the export `fractionColor(fraction: number, redAt = 0.9): string`, the existing neutral → amber → red blend. `contextColor` calls it with `contextFraction(usage)` and its auto-compact red end. `context-meter.ts` is added to `dia-chat`'s `plugin.json` `exports`.
- `plugins/dia-cost/renderer.ts` adds `{ id: 'plan-limits', order: 60, title: 'Plan limits', component: ({ paneId }) => createElement(PlanLimitsCard, { paneId, planUsageAtoms, refresh: refreshPlanUsage }) }` to `RailCardsSlot`, after Usage (order 50).

### Claude Code (`plugins/dia-claude-code/plan-usage.ts`, new)

```ts
/** Longest a usage read may take before it counts as failed. */
export const PLAN_USAGE_TIMEOUT = Duration.seconds(30)

/** Reads the raw reply of the usage call once. */
export type PlanUsageRead = Effect.Effect<unknown, PlanUsageReadFailed>

/** Calls the experimental usage method of `query` with `{ skipBehaviors: true }`; fails when it is missing, throws or times out. */
export const usageOf: (query: object) => PlanUsageRead

/** The read against the install `install` resolves, as `withIdleQuery(path, cwd, usageOf)`. */
export const readPlanUsage: (install: ClaudeInstall, cwd: string) => PlanUsageRead

/**
 * Claude Code's plan usage: `read` gives the account's limits, and each session's rate limit
 * events update them between reads.
 */
export const makeClaudePlanUsage: (read: PlanUsageRead) =>
  Effect.Effect<ClaudePlanUsage, never, Scope.Scope>

/** {@link PlanUsageSource} plus the hook a session feeds; only the session receives this type. */
export interface ClaudePlanUsage extends PlanUsageSource {
  /**
   * Applies one SDK message a session received. A `rate_limit_event` can change the reading; a
   * `result` (a turn end) starts a read when none started in the last `PLAN_USAGE_MIN_INTERVAL`.
   * Returns without waiting for the read it starts.
   */
  readonly observe: (message: SDKMessage) => Effect.Effect<void>
}
```

- **Wiring:** `host.ts` builds it as `makeClaudePlanUsage(readPlanUsage(install, ctx.dataDir))` (the data directory is the model probe's `cwd` too), as `makeModelCatalog(ctx, probeModels(install))` takes its probe. `makeClaudeCodeBackend` deps gain `planUsage: ClaudePlanUsage`; the backend exposes only `changes` and `refresh` as `planUsage`. `openClaudeCodeSession(options, install, reportStartupFailure, observe)` gains a fourth parameter, carried in `SessionLaunch.observe`, and its `Stream.runForEach(events, …)` loop calls `launch.observe(event)` for each event. The test callers in `session-queue.test.ts`, `session-rewind.test.ts` and the other session tests pass a no-op `observe`.
- **State,** created in `makeClaudePlanUsage` and shared by every subscriber and session: `state: SubscriptionRef<{ reading: PlanUsage, refreshing: boolean }>`, where a stored `PlanLimits` always has `refreshing: false`, and `flight: Ref<{ lastStart: Option<number>, running: Option<Deferred<void>> }>`. `changes()` calls `requestRead(false)`, then emits `SubscriptionRef.changes(state)` mapped with `reading._tag === 'PlanLimits' ? { ...reading, refreshing } : reading`, then `Stream.changesWith((a, b) => Equal.equals(a, b))`.
- **`requestRead(force)`** reads `Clock.currentTimeMillis`, then one `Ref.modify(flight, …)` decides: `Join(deferred)` when `running` is set; `Start(deferred)` when `force` or `PLAN_USAGE_MIN_INTERVAL` has passed since `lastStart` (setting `lastStart` and `running` in the same step); `Skip` otherwise. Only `Start` forks a read. Two subscribers, or a subscriber and a `result`, therefore never start two reads. `refresh()` is `requestRead(true)` followed by awaiting the `Deferred`. The forked read sets `refreshing` true when it starts and, in `Effect.onExit` (success, failure or interruption), sets `refreshing` false, clears `running` and completes the `Deferred`.
- **Read:** started reads are forked into the `Scope` given to `makeClaudePlanUsage`, so `observe` never holds up the session's event loop (`session.ts:653`) and closing the plugin interrupts a running read. `install.resolve` gives the path; with none, the read fails with `NOT_INSTALLED_REASON` (as `model-catalog.ts:73`). `withIdleQuery(path, cwd, …)` calls `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` with `PLAN_USAGE_TIMEOUT`. The method is looked up with `Predicate.hasProperty` and `Predicate.isFunction`; when missing, the read fails with the reason `Claude Code has no usage call`. Reads never overlap: a request during a read joins it (a `Deferred` held in a `Ref`). Log: `logDebug` at read start; `logInfo` at success with the window count; `logWarning` at failure with the reason.
- **Mapping a response:** decoded with a local schema of only the fields used, so other fields (the live reply has `limits[]`, `spend` and more) are ignored. `rate_limits_available: false` or `rate_limits: null` → `NoPlanLimits`. `five_hour` → `session`, `seven_day` → `weekly`, each `model_scoped` row → a `models` entry. Only when `model_scoped` is absent (an empty array means the server listed none) do `seven_day_opus` and `seven_day_sonnet` become entries labelled `Opus` and `Sonnet`. A window with `utilization: null` or a non-finite value is left out; a value outside 0–100 is clamped with a `logWarning` (whether the server can report over 100 is unverified), so one odd value cannot fail the whole read. An unparseable `resets_at` becomes null. No window left → `NoPlanLimits`. A successful read replaces the whole reading, including windows an event changed while it ran, and always sets `readAt` to the `Clock` time, even when the values are unchanged.
- **A failed read** (no install, timeout, thrown call, decode failure) keeps the current reading and `readAt`. A failed first read leaves the card hidden, with no refresh button, until the next `result` or subscription after 60 s; this follows the user's choice to hide the card when there are no limits.
- **`observe` on `rate_limit_event`:** `rate_limit_info` is decoded with a local lenient schema; a field that fails to decode is ignored. Two places update the session and weekly windows only:
  1. `unifiedWindows.five_hour` / `unifiedWindows.seven_day` (present in the live reply, not declared in the 0.3.311 types), each with a numeric `utilization`.
  2. The declared top-level `utilization` with `rateLimitType` `five_hour` or `seven_day`, used only when `unifiedWindows` has no entry for that window.

  Both are read as fractions: `usedPercent = utilization × 100`. A value above 1 is ignored with a `logWarning` naming the value, rather than shown as a wrong percentage. `resetsAt` is epoch seconds; a window keeps its old `resetsAt` when the event has none. Events never add or change `models`. An event that changes a window sets `readAt` and logs `logDebug`; one that changes nothing leaves the reading unchanged. On `NoPlanLimits` (including after a `rate_limits_available: false` read), an event creates a `PlanLimits` with only the windows it carries and `readAt` set to the `Clock` time of the event; a test names this case.
- **Throttle:** the time of the last read start is held in a `Ref` and compared with `Clock.currentTimeMillis`. A subscription to `changes()` and a `result` message start a read only when `PLAN_USAGE_MIN_INTERVAL` has passed. Every `result` counts, including the silent result of a message that starts no turn and error results; subagents emit no `result` (`sdk.d.ts:6004`: one result per turn). `refresh()` always starts one (or joins the running one).

## Versions

No `PLUGIN_API_VERSION` bump: the rule in `src/shared/plugin/manifest.ts:16-22` covers the plugin context, which this change does not touch (only plugin modules and their `exports`). No `PROTOCOL_VERSION` bump: plugin RPCs are not in `DiaRpcs`.

## Tests

Written under the `testing-principles` skill. `dia-claude-code/plan-usage.test.ts` drives a fake idle-query `use` function and `TestClock` (criteria 4, 5, 7, mapping, failures); `dia-agent-adapters` tests cover `FollowPlanUsage` switching and the unregistered case, and `agentBackendProblems` for `planUsage`; `dia-cost/plan-limits-card.test.tsx` covers rows, hiding and the refresh button (criteria 2, 3, 6).

## Internal decomposition

- **`dia-agent-adapters/plan-usage.ts`** — the `PlanUsage` schema and the `PlanUsageSource` interface; knows nothing about any agent.
- **`dia-claude-code/plan-usage.ts`** — owns the reading for one install: the read, the response mapping, event folding and the throttle.
- **`dia-cost/plan-limits-card.tsx`** — owns presentation: rows, meters, time text, refresh button.

## Design rationale

**Optional backend member grouped as one object.** `planUsage?: PlanUsageSource` holds `changes` and `refresh` together, so an adapter cannot offer one without the other. `discoverSessions` set the precedent for an optional member; ADR-0086 lets adapters differ in what they offer. Both members are functions, as `models` and `refreshModels` are.

**The adapter owns the refresh policy.** The throttle, the turn-end trigger and the event folding live in Claude Code's module; the card only follows the stream and asks for a refresh (Information Hiding). Another adapter can read its limits differently without changing the contract. `observe` is on `ClaudePlanUsage`, which only the session receives; the backend exposes the narrower `PlanUsageSource`.

**No cache in the registry.** Following `planUsage.changes()` per subscription means no read starts at app start, only when a card shows; caching it as the registry caches `models` would start a `claude` process at every launch.

**Named windows instead of a list.** `session` and `weekly` are fields, so a reading cannot hold two session windows or put them out of order (Define Errors Out of Existence).

**Two sources, one reading.** The experimental call gives every window before any turn; rate limit events keep the session and weekly windows current during turns and remain if the experimental method is removed (the user's choice). Per-model windows come only from the usage call, because events label models differently from `model_scoped` and would add duplicate rows.

**Card in `dia-cost`.** `dia-cost` already owns the Usage card and imports `RailCardsSlot`; putting the card in `dia-agent-adapters` would make that plugin depend on `dia-chat`.

**One reading per adapter.** Plan limits belong to the signed-in account, so one reading serves every pane of that adapter.

## Rejected alternatives

- **Separate optional `planUsage()` and `refreshPlanUsage()` members**, mirroring `models`/`refreshModels` — rejected: allows an adapter with one and not the other.
- **Registry-cached `SubscriptionRef` for plan usage** — rejected: the read would start when the adapter registers (see Design rationale).
- **Card resolves the adapter on the Host by run id** — rejected: `dia-agent-adapters` would need the `Runs` service; the renderer already has the pane's `backend` in the workspace.
- **A separate `turnEnded` hook on `ClaudePlanUsage`** — rejected: `observe` already sees each `result` message, so one method covers both.
- **Polling on an interval** — rejected by the user (one process start per read).

## Observed SDK behaviour (Agent SDK 0.3.311, Claude Code 2.1.336, 2026-12-09)

Neither is in the official docs (https://code.claude.com/docs/en/agent-sdk/typescript.md documents neither the usage call nor `unifiedWindows`); both were observed by running the SDK against the user's install. They go into `docs/reasoning/` with the implementation.

- An idle query (no turn started) answers `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` in 2.2 s with `five_hour`, `seven_day` and `model_scoped` windows, `utilization` 0–100.
- One Haiku turn emitted `{"status":"allowed","resetsAt":1796794200,"rateLimitType":"five_hour",…,"unifiedWindows":{"five_hour":{"utilization":0.42,"resetsAt":1796794200,"status":"allowed"},"seven_day":{"utilization":0.71,…}}}`: no top-level `utilization`, fractions inside `unifiedWindows`.
- Unverified: the unit of the declared top-level `utilization`. It was not present in the observed event. The spec reads it as a fraction, like its sibling `unifiedWindows` values, and ignores values above 1.

## Refinement record

### Round 1

**Applied**
- *Correctness (blocker)* — the registry caches `models()` in a `SubscriptionRef` per registration (`adapter-registry.ts:68-84`), so "subscribing starts a read" would have started it at app start. `changes` is now a function, and `FollowPlanUsage` follows it per subscription.
- *Correctness (blocker)* — `plan-usage.ts` and `context-meter.ts` were not in their plugins' `plugin.json` `exports`; both are added.
- *Correctness (blocker)* — `contextColor` takes a `ContextUsage`, not a fraction; `fractionColor` is extracted.
- *Correctness (major)* — the top-level event `utilization` unit is unobserved; it is now used only when `unifiedWindows` lacks the window, and values above 1 are ignored. Criterion 4 now names `unifiedWindows`.
- *Correctness (major)* — event model labels (`Opus`) could duplicate `model_scoped` labels; events no longer touch `models`.
- *Correctness (major)* — `tabOf` returns a `Result`; the card unwraps it.
- *Correctness (major)* — the card's atoms need `ctx` for `followHost`; `makePlanUsageAtoms(ctx)` as in `usage-card.tsx`.
- *Deep Modules (major)* — `turnEnded` dropped; `observe` treats `result` as the turn end. Session wiring stated with its signature change.
- *POLA (major)* — a successful read always sets `readAt`.
- *Project rules (major)* — `Percent` defined, JSDoc on every export, schema-derived types, `Duration` constants, `formatResetTime` reused, logging stated.
- *Define Errors Out of Existence (major)* — the window list became named `session`/`weekly` fields plus `models`.
- *Information Hiding (minor)* — the backend exposes `PlanUsageSource`; `observe` stays with the session.
- *Fail Fast (minor)* — `NoPlanLimits.refreshing` dropped; the hidden card never shows it.
- *Correctness (minor)* — an empty `model_scoped` does not fall back to `seven_day_opus`/`seven_day_sonnet`.
- *Wording (minor)* — criterion 3 adds the unregistered-adapter test; the registry-cache alternative is recorded.

### Round 2

**Applied**
- *Correctness (blocker)* — where the shared reading lives was not stated; `state`, `lastStart` and `running` are defined.
- *Correctness (major)* — a read started from `observe` would block the session loop for up to 30 s; reads are forked into the constructor's `Scope`.
- *Correctness (major)* — the card's `refresh` was undefined; `refreshPlanUsage` is built in `setup`.
- *Correctness (blocker, found while adjudicating)* — `followHost(ctx, …)` targets the calling plugin's host; the card targets `'dia-agent-adapters'`.
- *Correctness (minor)* — atom value shape, `keepAlive`, silent and error results, a failed first read, `DateTime` → epoch ms, and the missing-install reason are stated.
- *Project rules (minor)* — the Tests section names `testing-principles` and `TestClock`.
- *Fail Fast (minor)* — `Percent` uses `Schema.Finite`, which rejects NaN and infinities.

**Rejected**
- *Pull Complexity Downwards (minor), `refreshing` in `PlanLimits`* — the reviewer only noted it; one stream carries both, and the card needs both together.

### Round 3

**Applied**
- *Correctness (major)* — two refs could not decide join-or-start atomically, and an interrupted read left joiners waiting; one `flight` ref with `Ref.modify`, and `Effect.onExit` completes the `Deferred`.
- *Correctness (major)* — a read replaces the whole reading; `refreshing` is set and cleared by the read; out-of-range utilization is clamped instead of failing the read.
- *Define Errors Out of Existence (minor)* — the pseudo-type `PlanLimits-without-refreshing` is replaced by `PlanUsage` with `refreshing: false` stored.
- *Correctness (minor)* — `Equal.equals` passed through a lambda; registrations use `Stream.changes`.
- *Project rules (minor)* — version rules stated (no bumps, with the rule cited).
- *Correctness (minor)* — an event on `NoPlanLimits` and its `readAt` are stated and tested.
- *Wording (minor)* — the disabled button is display only; the guarantee is in `requestRead`.

### Implementation

- *Testability* — `makeClaudePlanUsage` takes the read as a parameter instead of `(install, cwd)`, following `makeModelCatalog(ctx, probeModels(install))`, so tests drive it with a fake read and never start `claude`. The missing-method check moved into `usageOf(query)`.

- *DESIGN.md No Middle Dot Rule* — the labels `Weekly · Fable` used a middle dot; rows are labelled `Session`, `Weekly, all models` and `Weekly, <model>`, with the reset time on its own line.
- *Renderer rule* — the card takes `nowMs` from `useNow(Duration.minutes(1))`, so the times stay current while the card is shown; `PlanLimitsView` takes `usage`, `nowMs` and `onRefresh` so tests render it without the workspace.

### Round 1 (rejected)

- *Project rules (minor), `cva` for the meter* — the meter has no prop-driven variants; its colour is computed, as in `context-card.tsx`.
