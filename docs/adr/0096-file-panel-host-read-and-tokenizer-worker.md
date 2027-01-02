---
status: "accepted, amended by ADR-0110"
date: 2026-12-05
decision-makers: William Pei
---

# Read files for the File panel through a host stream, and tokenize in a Web Worker

## Context and Problem Statement

Issue #336 opens a file an agent names in the pane's right panel. The renderer has no file system access, files can be tens of megabytes, and Shiki tokenizes about 1 MB in 6.1 seconds on one core. ADR-0095 tokenizes code fences on the renderer's main thread and defers the worker to this change.

How does the File panel read a file, how much of it is highlighted, and where does tokenizing run?

## Decision Drivers

* The first lines of a large file show before the whole file has arrived.
* The main thread stays responsive while a file is tokenized.
* Every crossing between processes or threads is schema-checked, as at dia's other boundaries.
* A file that is too large, binary or missing shows a message saying so, not an error.

## Considered Options

* A `dia-files` plugin whose host streams the file (`ReadFile`) as a header then UTF-8 text in 64 KB parts, capped at 50 MB; tokenizing in one Web Worker served over Effect RPC; the first 2,000,000 characters highlighted.
* Read the whole file in one call and tokenize all of it.
* Tokenize only the lines around the viewport.

## Decision Outcome

Chosen option: "a host stream, a tokenizer worker over Effect RPC, and a 2,000,000-character highlight limit", because it shows lines as they arrive, keeps tokenizing off the main thread, and bounds tokenizing to about 12 seconds of the worker's time.

* `ReadFile` (`plugins/dia-files/calls.ts`) emits one `FileHeader { size, kind }` and, for text, `FileText` parts. It fails with `FileNotFound`, `NotAFile`, `FileTooLarge` (over 50,000,000 bytes), `FileIsBinary` (a NUL byte in the first 64 KB) or `FileUnreadable`. An image ends after its header; the renderer loads it through `dia-image:` (ADR-0093).
* `dia-highlight` runs Shiki in one module Web Worker (`tokenizer-worker.ts`), reached through `RpcClient.layerProtocolWorker` and `RpcServer.layerProtocolWorkerRunner`. Code fences and files share it. This completes the worker ADR-0095 deferred.
* `Highlight.openDocument(path)` returns a document that grows by appending. Lines starting at or after character 2,000,000 are not sent to the worker and stay plain.
* `window.dia.revealPath` shows files as well as directories.

### Consequences

* Good, because a 50,000-line file shows its first lines and keeps fewer than 200 line elements in the DOM.
* Good, because tokenizing a file no longer blocks scrolling or typing.
* Bad, because a code fence's tokens can wait behind a running `AppendDocument` call, about 0.4 seconds for a 64 KB part.
* Bad, because lines past character 2,000,000 are not highlighted.

## Pros and Cons of the Options

### Read the whole file in one call and tokenize all of it

* Good, because there is one call and no stream protocol.
* Bad, because nothing shows until the whole file has arrived.
* Bad, because a 50 MB file takes about 5 minutes of one core to tokenize.

### Tokenize only the lines around the viewport

* Good, because tokenizing time does not grow with the file.
* Bad, because a line inside a multi-line comment or string that started above the viewport gets wrong colours.

## More Information

* Design: the `dia-files` design spec (deleted, in git history).
* Amends ADR-0095, which tokenized on the main thread.
