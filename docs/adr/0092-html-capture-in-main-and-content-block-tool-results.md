---
status: accepted
date: 2026-12-05
decision-makers: William Pei
---

# Electron main renders agent HTML in a hidden window and returns a screenshot, and a dia tool result is a list of MCP content blocks

## Context and Problem Statement

Issue #295 adds an `html_preview` dia tool. An agent in a thread passes it an HTML document; dia shows the document inline in the thread and returns a screenshot of the rendered page to the agent, so the agent can check its own output. Two parts of dia cannot do this today. A dia tool result is `{ text, isError }` (`src/host/session/dia-tools.ts`), and `plugins/dia-tools/mcp-server.ts` sends it as one MCP text block, so a tool cannot return an image. Plugins load only in the Host, an Electron `utilityProcess` (ADR-0021), and in the renderer; neither can open a `BrowserWindow`. How does a plugin get a screenshot of an HTML document, and how does a tool return it to the agent?

## Decision Drivers

* The screenshot is produced whether or not the thread is on screen.
* The screenshot shows the pixels Chromium draws, so the agent sees what the user sees.
* Agent-written HTML reaches neither the Host, the renderer's DOM, nor the network.
* Electron main holds as little reloadable logic as possible (ADR-0021).

## Considered Options

* Main renders the HTML in a hidden window and returns a PNG; plugins call it as `ctx.window.captureHtml`
* The plugin's renderer entry renders the HTML in a hidden iframe and rasterises its DOM with a script
* The Host runs a headless browser (Playwright)

## Decision Outcome

Chosen option: "Main renders the HTML in a hidden window and returns a PNG; plugins call it as `ctx.window.captureHtml`", because it is the only option that draws real Chromium pixels without a second browser and without dia's window showing the thread.

Capture:

* Main gains one generic capability: render an HTML string at a given width in a hidden, sandboxed `BrowserWindow` and return the PNG, the content height and the page's console messages. The window uses its own in-memory session partition that cancels every request except `data:` URLs, and denies navigation and new windows.
* The Host asks main with a `CaptureHtml` message over `parentPort` and main answers with `HtmlCaptured`. The Host offers the capability to plugins as `ctx.window.captureHtml`, beside `ctx.window.notify`.
* Everything specific to `html_preview` (the tool, its inline view, theming and the iframe policy) lives in a `dia-html-preview` plugin.

Tool results:

* `DiaToolResult` becomes `{ content, isError }`, where `content` is a non-empty list of blocks: text, image and resource link, in the shapes MCP's `CallToolResult` uses. `toolText`, `toolError` and `toolImage` build them. `mcp-server.ts` sends the blocks unchanged.

Designs: the `tool-result-content` design spec (deleted, in git history) (tool results) and `docs/designs/html-capture.md` (capture). Amends ADR-0021 (main's role) and ADR-0075 (the tool result type).

### Consequences

* Good, because any plugin can return images or links from a tool, and any plugin can screenshot HTML.
* Good, because the screenshot matches what the inline preview draws.
* Bad, because main gains logic that changes only with a dia core update.
* Bad, because every bundled plugin's `api` version changes with the new result type.

## Pros and Cons of the Options

### The plugin's renderer entry renders the HTML in a hidden iframe and rasterises its DOM with a script

* Good, because the kernel and main do not change.
* Bad, because a DOM rasteriser redraws the page and gets some CSS wrong (filters, blend modes, some fonts).
* Bad, because it needs dia's window open.

### The Host runs a headless browser (Playwright)

* Good, because the kernel and main do not change.
* Bad, because it downloads and runs a second Chromium besides Electron's.

## More Information

* Claude Code passes a PNG, JPEG, GIF or WebP image block in an MCP tool result to the model, possibly scaled down, and the result counts against `MAX_MCP_OUTPUT_TOKENS` (code.claude.com/docs/en/mcp, "Images in tool results" and "MCP output limits and warnings", checked 2026-12-05). What the model receives for a `resource_link` block is not documented there.
* `webContents.capturePage(rect, { stayHidden: true })` captures a window created with `show: false` (Electron 45 `electron.d.ts`, `capturePage`).
