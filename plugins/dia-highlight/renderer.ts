import type { PluginServices, PluginSetup } from '@dia/plugin'
import { Clock, Duration, Effect } from 'effect'
import { codeBlockFor } from './code-block'
import { HighlightKey } from './highlight'
import { createShikiHighlighter } from './shiki-highlighter'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    const highlighter = yield* Effect.acquireRelease(createShikiHighlighter, (loaded) =>
      Effect.sync(() => loaded.core.dispose()).pipe(
        Effect.andThen(Effect.logDebug('Shiki disposed'))
      )
    ).pipe(
      Effect.catch((error) =>
        Effect.logError('Shiki failed to load', error.cause).pipe(Effect.as(undefined))
      )
    )
    if (highlighter === undefined) return
    yield* ctx.provide(HighlightKey, { CodeBlock: codeBlockFor(highlighter) })
    const finished = yield* Clock.currentTimeMillis
    yield* Effect.logInfo('Shiki loaded', {
      duration: Duration.format(Duration.millis(finished - started))
    })
  }).pipe(Effect.forkScoped, Effect.asVoid)

export default setup
