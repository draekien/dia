import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { SystemPromptHook } from '@dia-plugin/dia-runs/system-prompt'
import { Effect } from 'effect'

const VIDEO_PROMPT =
  'To show the user a video file on this computer, write ![title](<path/to/video.webm>) in your reply, with forward slashes in the path. .webm and .mp4 files play inline.'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    yield* ctx.intercept(SystemPromptHook, (_input, next) =>
      Effect.map(next, (lines) => [...lines, VIDEO_PROMPT])
    )
    yield* Effect.logDebug('Video prompt added to run system prompts')
  })

export default setup
