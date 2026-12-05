import type { PluginServices, PluginSetup } from '@dia/plugin'
import { Clock, Duration, Effect } from 'effect'
import { codeBlockFor } from './code-block'
import { HighlightKey } from './highlight'
import { makeHighlightDocument } from './highlight-document'
import { CodeLine } from './highlighted-line'
import { makeTokenizerClient } from './tokenizer-client'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    const client = yield* makeTokenizerClient
    const ready = yield* client.Ready().pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logError(
          'Shiki failed to load',
          error._tag === 'TokenizerLoadFailed' ? error.message : String(error)
        ).pipe(Effect.as(false))
      )
    )
    if (!ready) return
    yield* ctx.provide(HighlightKey, {
      CodeBlock: codeBlockFor(client),
      CodeLine,
      openDocument: (path) => makeHighlightDocument(client, path)
    })
    const finished = yield* Clock.currentTimeMillis
    yield* Effect.logInfo('Shiki loaded', {
      duration: Duration.format(Duration.millis(finished - started))
    })
  }).pipe(
    Effect.catch((error) => Effect.logError('The tokenizer worker could not start', String(error))),
    Effect.forkScoped,
    Effect.asVoid
  )

export default setup
