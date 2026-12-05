import { Effect, type Scope } from 'effect'
import { RpcTest } from 'effect/rpc'
import { TokenizerHandlers } from './tokenizer-handlers'
import { type TokenizerClient, TokenizerRpcs } from './tokenizer-rpcs'

/**
 * A `TokenizerClient` whose calls run the worker's handlers in the current thread, with no worker and
 * no serialisation. For tests of code that takes a `TokenizerClient`; it holds its state until the
 * scope closes.
 */
export const makeInProcessTokenizerClient: Effect.Effect<TokenizerClient, never, Scope.Scope> =
  RpcTest.makeClient(TokenizerRpcs).pipe(Effect.provide(TokenizerHandlers))
