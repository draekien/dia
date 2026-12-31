import type { HostPluginContext, PluginSetup } from '@dia/plugin'
import { CreatorThreadStarterKey } from '@dia-plugin/dia-creator/threads'
import { type Git, GitKey } from '@dia-plugin/dia-git/git'
import { directorySource } from '@dia-plugin/dia-skills/directory'
import { SkillSourceRegistryKey } from '@dia-plugin/dia-skills/registry'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, Option, Path, Ref } from 'effect'
import { MetaRepoKey } from './contract'
import {
  ensureMetaFiles,
  ensureMetaRepo,
  META_PLUGIN_NAME,
  makeMetaRepo,
  metaPluginDirectory,
  metaSkillsDirectory
} from './meta-repo'
import { serveMetaRepoCalls } from './serve-calls'
import { makeShippedSkills } from './shipped-skills'

const setup: PluginSetup<HostPluginContext> = (ctx) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const directory = path.join(ctx.dataDir, 'repo')
    const skillsSource = import.meta.dirname
    yield* ensureMetaFiles(directory, skillsSource)
    const shippedSkills = yield* makeShippedSkills({
      directory,
      skillsSource,
      dataDir: ctx.dataDir
    })
    const git = yield* Ref.make(Option.none<Git>())
    yield* ctx.whenProvided([GitKey], ({ git: provided }) =>
      Effect.acquireRelease(Ref.set(git, Option.some(provided)), () =>
        Ref.set(git, Option.none())
      ).pipe(
        Effect.andThen(
          ensureMetaRepo(directory, skillsSource, provided).pipe(
            Effect.catch((error) =>
              Effect.logWarning('Could not create the meta repo files', { directory, error })
            ),
            Effect.andThen(shippedSkills.sync(provided)),
            Effect.forkScoped
          )
        ),
        Effect.provide(NodeServices.layer)
      )
    )
    yield* ctx.whenProvided([CreatorThreadStarterKey], ({ creatorThreadStarter }) =>
      shippedSkills.raiseConflicts(creatorThreadStarter)
    )
    const metaRepo = yield* makeMetaRepo(directory, Ref.get(git))
    yield* ctx.provide(MetaRepoKey, metaRepo)
    yield* serveMetaRepoCalls(ctx, metaRepo)
    const skills = yield* directorySource('meta', {
      directory: metaSkillsDirectory(path, directory),
      group: 'Meta repo',
      plugin: Option.some(META_PLUGIN_NAME),
      pluginPath: Option.some(metaPluginDirectory(path, directory))
    })
    yield* ctx.whenProvided([SkillSourceRegistryKey], ({ skillSourceRegistry }) =>
      skillSourceRegistry.register(skills)
    )
    yield* Effect.logInfo('Meta repo provided', { plugin: ctx.name, directory })
  }).pipe(Effect.provide(NodeServices.layer))

export default setup
