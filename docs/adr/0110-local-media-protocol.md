---
status: accepted
date: 2026-12-23
decision-makers: William Pei
---

# Serve local images and videos through `dia-media:`, streaming byte ranges

## Context and Problem Statement

Agents record videos with tools such as Playwright, which writes `.webm` by default. `dia-image:` (ADR-0093) serves only image files and reads a whole file into one response, and the File panel (ADR-0096) reports a video as a binary file. How does the renderer play and seek a video file of any size from an absolute path on disk?

## Decision Drivers

* A `<video>` element seeks by requesting byte ranges.
* A recording can be larger than the 50 MB the File panel reads.
* The path and origin refusals of ADR-0093 must apply to videos.

## Considered Options

* Rename `dia-image:` to `dia-media:` and stream files with byte ranges
* Add a third privileged scheme for videos
* Send the video bytes to the renderer over RPC

## Decision Outcome

Chosen option: "Rename `dia-image:` to `dia-media:` and stream files with byte ranges", because images and videos share every path and origin rule, so one handler holds them.

* `dia-media:` serves png, jpg, jpeg, gif, webp, svg, webm and mp4. It is registered `standard`, `secure` and `stream`.
* The response body reads the file as the renderer reads the body. A single `Range` gets 206, a range outside the file 416. A header with several ranges, or one that does not parse, gets the whole file.
* `ReadFile` answers a video with a `FileHeader` of kind `video` and no content, and `FileTooLarge` does not apply to video.

### Consequences

* Good, because a video of any size plays and seeks, and no copy is made.
* Good, because images are streamed by the same code.
* Bad, because any process that controls dia's renderer can now read every video file the user can read, as well as every image.

## Pros and Cons of the Options

### Add a third privileged scheme for videos

* Good, because the image handler does not change.
* Bad, because the path and origin checks exist twice.

### Send the video bytes to the renderer over RPC

* Good, because no protocol handler changes.
* Bad, because the whole file crosses two IPC hops before it plays.

## More Information

* Amends ADR-0093 (scheme name, served types, streaming) and ADR-0096 (`video` header kind, no size limit for video).
* Design: `docs/designs/video-playback.md`.
* Verified on Electron 45.0.0 on Windows: a `<video>` request carries `initiatorOrigin` and `Range`, and seeking cancels the response stream of the replaced request.
