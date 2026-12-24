import * as os from 'node:os'
import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { AgentAdaptersKey } from '@dia-plugin/dia-agent-adapters/registry'
import { SkillSourceRegistryKey } from '@dia-plugin/dia-skills/registry'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Duration, Effect } from 'effect'
import { makeClaudeCodeBackend } from './backend'
import {
  ChangeClaudePlugins,
  ReadAvailableClaudePlugins,
  ReadClaudePluginOptions,
  ReadClaudePlugins,
  ReloadClaudeSessions,
  SaveClaudePluginOptions
} from './calls'
import { isExistingFile, makeClaudeInstall } from './claude-install'
import { makeClaudePlugins } from './claude-plugins'
import { makeClaudeHealth } from './health'
import { makeLiveSessions } from './live-sessions'
import { makeModelCatalog, probeModels } from './model-catalog'
import { makeClaudePlanUsage, readPlanUsage } from './plan-usage'
import { logShadowedCanUseToolWarnings } from './sdk-warnings'
import { claudeCodeSources } from './skills'
import { makeClaudeCodeTextGeneration } from './text-generation'
import { claudeProjectsDir, moveTranscriptFolders, sessionCwds } from './transcript-folders'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    yield* logShadowedCanUseToolWarnings(process)
    const services = yield* Effect.context<NodeServices.NodeServices>()
    const recentSessionCwds = yield* Effect.cachedWithTTL(sessionCwds, Duration.minutes(1))
    yield* ctx.onPathsMoved((move) =>
      Effect.gen(function* () {
        yield* moveTranscriptFolders(move, yield* claudeProjectsDir, recentSessionCwds)
      }).pipe(Effect.provideContext(services))
    )
    const install = yield* makeClaudeInstall(ctx, isExistingFile)
    const catalog = yield* makeModelCatalog(ctx, probeModels(install))
    const health = yield* makeClaudeHealth(install, ctx.dataDir, catalog.refreshModels)
    const planUsage = yield* makeClaudePlanUsage(readPlanUsage(install, ctx.dataDir))
    const sessions = yield* makeLiveSessions
    const backend = makeClaudeCodeBackend({ catalog, install, health, planUsage, sessions })
    const plugins = yield* makeClaudePlugins(install, ctx.dataDir)
    yield* ctx.serve(ReadClaudePlugins, ({ directory }) => plugins.read(directory))
    yield* ctx.serve(ReadAvailableClaudePlugins, ({ directory }) => plugins.available(directory))
    yield* ctx.serve(ChangeClaudePlugins, ({ change }, call) => plugins.change(change, call.id))
    yield* ctx.serve(ReadClaudePluginOptions, ({ plugin, directory }) =>
      plugins.readOptions(plugin, directory)
    )
    yield* ctx.serve(SaveClaudePluginOptions, ({ plugin, directory, values }) =>
      plugins.saveOptions(plugin, directory, values)
    )
    yield* ctx.serve(ReloadClaudeSessions, () => sessions.reload)
    const textGeneration = makeClaudeCodeTextGeneration({
      install,
      dataDir: ctx.dataDir,
      catalog
    })
    yield* ctx.whenProvided([AgentAdaptersKey], ({ agentAdapters }) =>
      agentAdapters.register(ctx, { label: 'Claude Code', backend, textGeneration })
    )
    yield* Effect.forkScoped(health.check)
    for (const source of yield* claudeCodeSources(os.homedir())) {
      yield* ctx.whenProvided([SkillSourceRegistryKey], ({ skillSourceRegistry }) =>
        skillSourceRegistry.register(source)
      )
    }
    yield* Effect.logInfo('Claude Code agent adapter set up', { plugin: ctx.name })
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
