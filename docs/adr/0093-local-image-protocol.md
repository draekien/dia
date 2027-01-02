---
status: accepted, amended by ADR-0110
date: 2026-12-05
decision-makers: William Pei
---

# Serve image files from absolute local paths to the renderer through a second privileged scheme, `dia-image:`

## Context and Problem Statement

Issue #335 shows the image files an agent reads (a `Read` of a `.png`, an MCP tool that names `[Image: source: <path>]`) and the local images an agent's reply names (`![chart](out/chart.png)`). The renderer runs at `dia://app` in a packaged build and at `http://localhost` in dev; neither origin can load `file:` URLs, and `serveRenderer` serves only files inside `out/renderer`. The files are already on the user's disk, and the user asked that dia re-read each file from its path every time and never keep a copy. How does the renderer load an image file from an arbitrary absolute path on disk without opening every local file, or a network share, to the renderer?

## Decision Drivers

* The renderer must show the file's current content, re-read on every view, with no copy in dia's storage.
* An agent's text is untrusted: a path it names must not reach a non-image file or a UNC network share (Windows sends NTLM credentials when it opens `\\host\share`).
* Only dia's own renderer may load these URLs.
* `protocol.registerSchemesAsPrivileged` may be called only once, before `ready`.

## Considered Options

* A second privileged scheme, `dia-image:`, served by main
* Serve local files from the existing `dia:` scheme under a path prefix
* Read the bytes in the Host and send them to the renderer as a data URL over RPC
* Copy each image into dia's profile when the tool call completes

## Decision Outcome

Chosen option: "A second privileged scheme, `dia-image:`, served by main", because it lets an `<img>` load the file directly with no copy and no RPC, and keeps the rules for local files apart from the rules for the renderer's own files.

`src/shared/local-image.ts` builds the URL, `dia-image://file/?path=<encodeURIComponent(path)>`, and parses it back. `src/main/local-image-protocol.ts` answers a request:

* 403 when the URL names no absolute path (a UNC path `\\host\share` or `//host/share` is not absolute), or the path's extension is not png, jpg, jpeg, gif, webp or svg.
* 403 when the request's `initiatorOrigin` is not one of the renderer origins (`dia://app`, and the dev server origin in dev).
* 404 when the file is missing or unreadable; the renderer then shows "Image no longer at <path>".
* 200 with the file's bytes, the `Content-Type` of its extension and `Cache-Control: no-store`.

`main` registers `dia-image` as `standard` and `secure` in the same `registerSchemesAsPrivileged` call as `dia`.

### Consequences

* Good, because the image is re-read from disk on every load and a deleted file shows as missing.
* Good, because a non-image file, a network share, or a request from another origin is refused in one place.
* Bad, because any process that controls dia's renderer can read every image file the user can read. The renderer already runs agent-provided Markdown under the sanitising rules in `docs/reasoning/2026-10-28-untrusted-markdown-urls.md`.
* Bad, because a `file:` URL with a host other than empty or `localhost` (`file://host/share/x.png`) is refused even when the share is trusted.

## Pros and Cons of the Options

### A second privileged scheme, `dia-image:`, served by main

* Good, because `<img src>` loads it with no renderer code beyond building the URL.
* Good, because its checks are independent of `serveRenderer`.
* Bad, because it adds one more scheme to register and keep in the privileged list.

### Serve local files from the existing `dia:` scheme under a path prefix

* Good, because no new scheme.
* Bad, because one handler then serves both the app's own files and untrusted paths, and a bug in the prefix check exposes one to the other.

### Read the bytes in the Host and send them to the renderer as a data URL over RPC

* Good, because no protocol handler.
* Bad, because every image crosses two IPC hops as base64, and the renderer needs async code per image.

### Copy each image into dia's profile when the tool call completes

* Good, because the transcript keeps the image after the file is deleted.
* Bad, because the user asked dia never to keep a copy.

## More Information

Design spec: the `agent-images` design spec (deleted, in git history). Electron security checklist, "Use a custom protocol instead of `file://`".
