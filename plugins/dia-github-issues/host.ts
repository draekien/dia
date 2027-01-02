import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { IssueAdaptersKey } from '@dia-plugin/dia-issue-adapters/registry'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect } from 'effect'
import { makeGithubIssues } from './github-issues'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const github = yield* makeGithubIssues.pipe(Effect.provide(NodeServices.layer))
    yield* ctx.whenProvided([IssueAdaptersKey], ({ issueAdapters }) =>
      issueAdapters.register(ctx, github)
    )
    yield* Effect.logInfo('GitHub issues adapter loaded', { plugin: ctx.name })
  })

/** Registers the GitHub issue adapter with `dia-issue-adapters`. Loaded by dia as the host entry of `dia-github-issues`. */
export default setup
