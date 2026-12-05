import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, FileSystem } from 'effect'
import { ReadFile } from './calls'
import { readFile } from './read-file'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* ctx.serve(ReadFile, ({ path }) => readFile(fs, path))
    yield* Effect.logInfo('File reading served', { plugin: ctx.name })
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
