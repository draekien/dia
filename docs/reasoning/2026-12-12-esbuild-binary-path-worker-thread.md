# esbuild's binary path must be set while esbuild starts its worker thread

**Date:** 2026-12-12

## Context

Issue #381: in a packaged build, main forked the Host with `ESBUILD_BINARY_PATH` set to the unpacked esbuild binary. Every process the Host starts inherited it, and esbuild's postinstall wrote dia's binary path into line 1 of `node_modules/esbuild/lib/main.js` of any repository where an agent or a dia terminal ran `pnpm install`. The fix limits the variable to the Host's startup.

## Reasoning / Learning

- esbuild 0.28.2 copies `process.env.ESBUILD_BINARY_PATH` into a module-level variable each time `lib/main.js` evaluates (`lib/main.js:1894`).
- esbuild's synchronous API (`transformSync`, `buildSync`) runs on a worker thread that esbuild starts on the first synchronous call (`lib/main.js:2177-2178`, `2396`). The worker evaluates `lib/main.js` again, and its `process.env` is a copy of the parent's taken when the worker starts.
- tsx 4.23.15 registers its hooks with `module.registerHooks` when Node supports it, as Electron 45 (Node 24.22.0) does. The hooks run on the main thread and call `transformSync`. On older Node, tsx falls back to `module.register`, whose hooks run on a loader thread that also copies `process.env` when `register()` runs.
- Rejected: importing `esbuild` with the variable set, then deleting the variable before `register()` (the approach issue #381 proposed). Also rejected: keeping the variable set until `register()` returns. Both leave esbuild's worker thread to start at the first `.ts` file tsx transforms, which happens after the delete. That worker spawned `resources/app.asar/node_modules/@esbuild/win32-x64/esbuild.exe` and failed with `ENOENT`, and every plugin failed with `The service is no longer running`.
- tsx caches transformed files under `os.tmpdir()/tsx-<user>`. A file found in that cache never reaches esbuild. A packaged check that reuses a cache filled by an earlier run can pass even when esbuild cannot start. Launch the check with `TEMP` and `TMP` set to an empty directory.
- A packaged build made from a checkout whose esbuild has a baked line 1 still works when the variable is missing, because esbuild falls back to the baked path. A check of the fix must first remove that line from `resources/app.asar.unpacked/node_modules/esbuild/lib/main.js`.

## Implication

- `registerTypeScriptLoader` in `src/host/typescript-loader.ts` sets `ESBUILD_BINARY_PATH` from `DIA_ESBUILD_BINARY_PATH`, calls `esbuild.transformSync('')` to start esbuild's worker thread, imports `tsx/esm/api` and calls `register()`, and only then removes both variables.
- Any later code that starts a thread or process needing esbuild's binary must run inside that window, or receive the path another way.
