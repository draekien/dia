import type { HostPluginContext } from '@dia/plugin'
import { Cache, Effect } from 'effect'
import { GetMetaRepo, PushMetaRepo, SetMetaRemote } from './calls'
import { type MetaRepo, MetaRepoFailed } from './contract'

const REMEMBERED_PUSHES = 16

const reportingDefects = <A>(effect: Effect.Effect<A>) =>
  effect.pipe(
    Effect.catchDefect((defect) =>
      Effect.logError('A meta repo call died', { defect }).pipe(
        Effect.as(MetaRepoFailed.make({ message: 'The meta repo call failed unexpectedly.' }))
      )
    )
  )

/**
 * Serves {@link GetMetaRepo}, {@link SetMetaRemote} and {@link PushMetaRepo} from `repo` for the
 * settings page, for as long as the scope it runs in is open. Call it once from the Host entry.
 */
export const serveMetaRepoCalls = Effect.fnUntraced(function* (
  ctx: HostPluginContext,
  repo: Pick<MetaRepo, 'state' | 'setRemote' | 'push'>
) {
  const pushes = yield* Cache.make({
    capacity: REMEMBERED_PUSHES,
    lookup: (_callId: string) => reportingDefects(repo.push)
  })
  yield* ctx.serve(GetMetaRepo, () => reportingDefects(repo.state))
  yield* ctx.serve(SetMetaRemote, ({ url }) => reportingDefects(repo.setRemote(url)))
  yield* ctx.serve(PushMetaRepo, (_payload, call) => Cache.get(pushes, call.id))
})
