import { HookKey } from '@dia/plugin'

/**
 * Adds lines to the system prompt of each session `dia-runs` opens. The input is the run's id and
 * working directory. The result is the lines in the order they follow the meta repo's text. Add one
 * with `ctx.intercept(SystemPromptHook, (input, next) => Effect.map(next, (lines) => [...lines, line]))`.
 */
export const SystemPromptHook = HookKey.make<
  { readonly runId: string; readonly directory: string },
  ReadonlyArray<string>
>('runs.systemPrompt')
