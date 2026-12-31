import type { PluginServices, PluginSetup } from '@dia/plugin'
import { Effect } from 'effect'
import { LocalVideo } from './local-video'
import { VideoKey } from './ui'

const setup: PluginSetup<PluginServices> = (ctx) =>
  Effect.gen(function* () {
    yield* ctx.provide(VideoKey, { Video: LocalVideo })
    yield* Effect.logDebug('Video player provided', { key: VideoKey.name })
  })

export default setup
