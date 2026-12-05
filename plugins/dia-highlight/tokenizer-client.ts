import * as BrowserWorker from '@effect/platform-browser/BrowserWorker'
import { Effect, Layer, type Scope } from 'effect'
import { RpcClient } from 'effect/rpc'
import type { WorkerError } from 'effect/workers/WorkerError'
import { type TokenizerClient, TokenizerRpcs } from './tokenizer-rpcs'

const spawnWorker = Effect.acquireRelease(
  Effect.sync(
    () => new Worker(new URL('./tokenizer-worker.ts', import.meta.url), { type: 'module' })
  ).pipe(Effect.tap(() => Effect.logDebug('Tokenizer worker spawned'))),
  (worker) =>
    Effect.sync(() => worker.terminate()).pipe(
      Effect.andThen(Effect.logDebug('Tokenizer worker terminated'))
    )
)

/**
 * Starts the tokenizer worker and returns a client of it. The worker runs until the scope closes;
 * calls run one at a time in the order they are made.
 */
export const makeTokenizerClient: Effect.Effect<TokenizerClient, WorkerError, Scope.Scope> =
  Effect.gen(function* () {
    const worker = yield* spawnWorker
    const protocol = RpcClient.layerProtocolWorker({ size: 1, concurrency: 1 }).pipe(
      Layer.provide(BrowserWorker.layer(() => worker))
    )
    const services = yield* Layer.build(protocol)
    return yield* RpcClient.make(TokenizerRpcs).pipe(Effect.provideContext(services))
  })
