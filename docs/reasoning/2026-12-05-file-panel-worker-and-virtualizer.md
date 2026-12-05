# What the tokenizer worker and the File panel's tests depend on

**Date:** 2026-12-05

## Context

PR 2 of issue #336 moved Shiki into a Web Worker reached over Effect RPC, added a host stream that reads files, and drew files with `@tanstack/react-virtual`. Each fact below cost a failed build, a hung test or a wrong design round to find.

## Reasoning / Learning

- **Vite builds workers as `iife` by default** (`vite/dist/node/index.d.ts`, `worker.format`). An `iife` worker cannot load Shiki's languages through dynamic `import()`, so `electron.vite.config.ts` sets `worker: { format: 'es' }` in the renderer block. The worker's import graph must import no `@dia-plugin/*`, no `@dia/plugin` and no React, because the plugin export resolution and the renderer plugins do not apply to worker bundles.
- **`BrowserWorker.layer(() => worker)` does not terminate a worker it did not spawn.** `tokenizer-client.ts` creates the worker in `Effect.acquireRelease` and calls `worker.terminate()` in the release, so closing the plugin scope ends the worker.
- **A `ctx.serve` handler returns a stream with no requirements** (`src/shared/plugin/api.ts`). `readFile` takes `FileSystem.FileSystem` as an argument; `host.ts` reads the service in setup, with `NodeServices.layer` provided.
- **`FileSystem.truncate` pads a file with `0x00` bytes.** A test file made only by `truncate` fails as `FileIsBinary`. `read-file.test.ts` writes 64 KB of text first, so the NUL check, which reads only the first 64 KB part, sees text.
- **The virtualizer reads `clientWidth` and `clientHeight` of the scroll element**, not `getBoundingClientRect` or `offsetHeight`. In jsdom both are 0, so no row is drawn. It also clamps a scroll target to `scrollHeight - clientHeight`, which is 0 in jsdom, so every `scrollTo` call goes to `top: 0`. `file-text-view.test.tsx` stubs `clientWidth`, `clientHeight` and `scrollHeight` on `HTMLElement.prototype`. The virtualizer also calls `scrollTo({ top: 0 })` once on mount; assert the last call, not the only call.
- **A `vi.mock('@dia/renderer-plugin', factory)` whose factory imports a module that itself imports `@dia/renderer-plugin` hangs the test file** with no error: the factory waits for a module that waits for the factory. `file-panel.test.tsx` imports `markdown-view` in `beforeAll` and the factory reads it from a hoisted object.
- **A `React.memo` component is an object, not a function.** `isHighlight` required `Predicate.isFunction(value.CodeLine)`, and `CodeLine` is `memo(...)`, so `HighlightKey` refused the value dia-highlight provided: every `useProvided(HighlightKey)` returned `undefined` and all code, fences included, drew plain. Tests that mock `useProvided` skip the key's check, so only the packaged app showed it. `highlight.test.ts` now checks `HighlightKey.is` on the provided value.
- **`shell.showItemInFolder` selects a file given a forward-slash path once `Path.resolve` has normalised it.** In the packaged app on Windows 11, Reveal for `C:/Users/<user>/dia-verify/fixture/src/a.ts` opened `fixture\src` in Explorer with `a.ts` selected, read back through `Shell.Application`'s `SelectedItems()`. A path passed to `showItemInFolder` without `resolve` was not tried.

## Implication

- Keep the tokenizer worker's imports to `effect`, `@effect/platform-browser` and Shiki.
- A test of another `useVirtualizer` view needs the same three jsdom stubs.
- Load a component that imports a mocked module after the mock is registered, never inside the mock factory.
- A `ServiceKey` guard for a component accepts a function or an object with `$$typeof`, and a test runs the key's `is` on the value the provider passes to `ctx.provide`.
