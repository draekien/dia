# esbuild's binary path must be set while tsx registers its loader thread

**Date:** 2026-12-12

## Context

Issue #381: in a packaged build, main forked the Host with `ESBUILD_BINARY_PATH` set to the unpacked esbuild binary. Every process the Host starts inherited it, and esbuild's postinstall wrote dia's binary path into line 1 of `node_modules/esbuild/lib/main.js` of any repository where an agent or a dia terminal ran `pnpm install`. The fix limits the variable to the Host's startup.

## Reasoning / Learning

- esbuild 0.28.2 copies `process.env.ESBUILD_BINARY_PATH` into a module-level variable when `lib/main.js` evaluates (`lib/main.js:1894`) and reads only that copy afterwards. Its service `spawn` passes no `env`.
- tsx's `register()` from `tsx/esm/api` calls `module.register('./esm/index.mjs?<uuid>')`. Asynchronous module hooks run on a separate loader thread, and `tsx/dist/esm/index.mjs` imports `esbuild` there, so the loader thread evaluates its own copy of esbuild.
- The loader thread's `process.env` is a copy taken when `module.register` runs. A Node v24.21.0 script that set `X`, called `module.register`, then deleted `X` printed `X = set-before-register` from the hooks' `initialize` and from their first `load`.
- Rejected: importing `esbuild` with the variable set and deleting it before `register()`, as issue #381 proposed. The main thread's esbuild got the path, but the loader thread's esbuild did not. In a packaged build with the baked path removed from `lib/main.js`, every plugin failed with `spawn ...\app.asar\node_modules\@esbuild\win32-x64\esbuild.exe ENOENT`.
- A packaged build made from a checkout whose esbuild has a baked line 1 still works when the variable is missing, because esbuild falls back to the baked path. A check of the fix must remove that line from `resources/app.asar.unpacked/node_modules/esbuild/lib/main.js` first.

## Implication

- `registerTypeScriptLoader` in `src/host/typescript-loader.ts` sets `ESBUILD_BINARY_PATH` from `DIA_ESBUILD_BINARY_PATH`, imports `tsx/esm/api`, calls `register()`, and only then removes both variables.
- Any later code that starts a worker thread or another `module.register` loader which needs esbuild's binary must run before the variable is removed, or receive the path another way.
