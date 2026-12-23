# xterm.js's default OSC 8 link handler opens nothing in dia

**Date:** 2026-12-23

## Context

Clicking a link in a dia terminal showed a confirmation dialog, and accepting it opened nothing.

## Reasoning / Learning

With no `linkHandler` option, xterm.js 6.0.0 (`src/browser/OscLinkProvider.ts`) calls `window.open()` with no URL and then sets `location.href` on the returned window. dia's `setWindowOpenHandler` in `src/main/index.ts` denies every new window, so `window.open()` returns `null` and the URL is never set. The main process logs `Blocked opening a non-web URL` for that window's blank URL.

## Implication

A renderer component opens an external link by passing the URL to `window.open(url)`. A library that opens a blank window and then assigns its location needs its open handler replaced.

xterm.js (`src/browser/Linkifier.ts`) activates a link on `mouseup` of any mouse button, including the `mouseup` that ends a text selection inside the link, so a `linkHandler` checks `event.button` and `terminal.hasSelection()`.
