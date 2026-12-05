# What Electron 45 does when main captures HTML in a hidden window

**Date:** 2026-12-05

## Context

`src/main/html-capture.ts` renders agent HTML in a hidden, frameless `BrowserWindow` on an
in-memory partition that cancels every non-`data:` request, and screenshots it (ADR-0092,
`docs/designs/html-capture.md`). Several Electron behaviours it depends on are not stated in
`electron.d.ts`, so a scratch Electron script established them on Windows.

## Reasoning / Learning

- `webContents.loadURL` resolves when a subframe fails to load. A page with
  `<iframe src="https://example.com">` fired `did-fail-load` with `ERR_BLOCKED_BY_CLIENT` and
  `isMainFrame` false, and `loadURL` resolved. Only a main-frame failure rejects it, so the
  capture treats a `loadURL` rejection as `load-failed` and needs no `did-fail-load` listener.
- In an unpackaged build, a page with no CSP, or with `unsafe-eval`, gets an "Electron Security
  Warning (Insecure Content-Security-Policy)" `console-message` at level `warning`. Its
  `sourceId` is the page's own `data:` URL, so it cannot be told apart from the page's messages
  by source. A page with a CSP that omits `unsafe-eval` does not get it, and a packaged build
  never prints it.
- `capturePage(undefined, { stayHidden: true })` returns the page's pixels for a `show: false`
  window. A frameless window created with `height: 1` and `useContentSize: true` has a 1 px
  viewport, so `scrollHeight` of `html` and `body` is the content height, including for
  `html, body { height: 100% }`.
- Windows does not clamp the hidden window's height: a 720 × 10,000 px content size captured as
  a 720 × 10000 PNG.
- A 512,000-character document loads as a base64 `data:` URL, and offline network emulation
  (`session.enableNetworkEmulation({ offline: true })`) does not stop it.

## Implication

Give every document passed to `ctx.window.captureHtml` a CSP without `unsafe-eval`, or its
console in development carries Electron's warning. Do not add a `did-fail-load` listener to fail
a capture: it fires for blocked subframes, which are expected.
