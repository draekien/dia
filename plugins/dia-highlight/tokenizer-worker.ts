import * as BrowserWorkerRunner from '@effect/platform-browser/BrowserWorkerRunner'
import { Effect, Layer } from 'effect'
import { RpcServer } from 'effect/rpc'
import { TokenizerHandlers } from './tokenizer-handlers'
import { TokenizerRpcs } from './tokenizer-rpcs'

const TokenizerServer = RpcServer.layer(TokenizerRpcs).pipe(
  Layer.provide(TokenizerHandlers),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BrowserWorkerRunner.layer)
)

Effect.runFork(Layer.launch(TokenizerServer))
