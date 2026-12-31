# Untrusted Markdown URLs and the `dia:` origin

**Date:** 2026-10-28

## Context

Assistant Markdown is untrusted. react-markdown's `defaultUrlTransform` blanks every scheme except `http`, `https`, `irc`, `ircs`, `mailto` and `xmpp`, but keeps relative URLs (ADR-0094). `setWindowOpenHandler` passed every `details.url` to `shell.openExternal`, and Markdown images loaded remote URLs as soon as they rendered.

## Reasoning / Learning

- The packaged renderer runs at `dia://app`, so a relative href such as `//attacker/share` resolves to `dia://attacker/share`, not to a `file://` UNC path. `serveRenderer` only serves files inside `out/renderer`.
- `details.url` in `setWindowOpenHandler` and the `url` in `will-navigate` are resolved absolute URLs. `src/main/external-url.ts` allows only `http:`, `https:` and `mailto:` through `shell.openExternal`, and both handlers use it.
- Node's `URL` in the main process reports `origin` as `'null'` for `dia://app/...`, because Node does not know that `dia:` is registered as a standard scheme. Comparing `new URL(url).origin` against `RENDERER_ORIGIN` therefore blocks the app's own navigations. `isAppNavigation` compares `${protocol}//${host}` instead. A packaged-build run showed the failure; the dev build, at `http://localhost`, does not show it.
- `urlTransformFor` in `plugins/dia-markdown/markdown-images.tsx` decides every image source, from Markdown and from raw HTML. The sanitize schema has no protocol check on `src`, because `rehype-sanitize`'s default reads `C:/x.png` as scheme `c` and removes it, and it drops `picture` and `source`, whose `srcset` the transform never sees. An absolute `http(s)` URL renders as a "Load image from <host>" button and loads only after a click, because no Content-Security-Policy restricts `img-src`. Any other URL goes through `resolveLocalPath` (`src/shared/local-media.ts`) against the pane's working directory: an absolute local path, a relative path, or a `file:` URL with an empty or `localhost` host resolves to an absolute path, which `LocalImage`, or the `dia-video` player for a `.webm` or `.mp4`, loads through the `dia-media:` scheme (ADR-0110). A UNC path, a `file:` URL with another host, another scheme, or a path that is neither an image nor a video file returns `null`, and `MarkdownImage` renders the image's alt text.

## Implication

Check origins of `dia:` URLs in the main process with scheme and host, not `URL.origin`. Verify navigation and link changes in a packaged build.
