---
status: "accepted"
date: 2026-12-31
decision-makers: William Pei
---

# A plugin declares an operation as a hook, and other plugins intercept it

## Context and Problem Statement

A plugin can offer a service and follow a stream, but it cannot stop, change or observe an operation another plugin performs. A plugin that blocks a dia tool call, or removes a secret from its result, needs a change in `dia-tools`. How does a plugin take part in an operation it does not own? (Issue #443.)

## Decision Drivers

* The plugin that performs an operation declares it, with no change in `src/`.
* An interceptor that enforces a rule must not be skipped because it is broken.
* An agent must be able to reload a plugin that intercepts the reload tool itself (ADR-0019).

## Considered Options

* One `intercept` operation that receives the input and the rest of the operation
* The five dispatch modes of cordis: `emit`, `parallel`, `serial`, `bail` and `waterfall`
* A lifecycle hook interface per plugin, as `Runs.addLifecycleHook`

## Decision Outcome

Chosen option: "One `intercept` operation that receives the input and the rest of the operation", because observing, stopping, retrying and changing a result are each one line of a handler.

* `HookKey.make<Input, Output, Failure>('tools.call')` names a hook. `ctx.runHook(key, input, operation)` runs `operation` inside its interceptors, and `ctx.intercept(key, (input, next) => …, { order })` adds one until the calling scope closes.
* An interceptor that dies makes the operation fail, including when an outer interceptor catches the defect.
* When an interceptor's scope closes, dia waits up to 30 seconds for calls running the interceptor's own code and then interrupts them. A call waiting in `next` is neither waited for nor interrupted.
* A hook works inside one process. A renderer plugin follows Host state with `followHost` (ADR-0068).
* The first hook is `tools.call`, declared by `dia-tools`. An interceptor cannot change the arguments, because the user may have approved the call with them.
* `Runs.addLifecycleHook` (ADR-0105) stays: it replays `opened` for runs that are already open, which an interceptor cannot do.

### Consequences

* Good, because a policy plugin needs no change in the plugin it applies to.
* Good, because one operation has one set of rules for order, failure and closing.
* Bad, because a broken interceptor stops every call of the hook until its plugin is unloaded. The log names the plugin.
* Bad, because calls run without a plugin's interceptors before it loads and while it reloads.

## Pros and Cons of the Options

### The five dispatch modes of cordis

* Good, because a listener that only observes needs no `next`.
* Bad, because the owner chooses the mode in advance, and a listener cannot do more than the mode allows.

### A lifecycle hook interface per plugin

* Good, because each interface states exactly what it offers.
* Bad, because each one defines its own rules for order, failure and closing.

## More Information

* Spec: `docs/designs/plugin-extension-points.md`, Part 2. Delivered by pull request 3 of #443.
* cordis: `packages/core/src/events.ts`.
