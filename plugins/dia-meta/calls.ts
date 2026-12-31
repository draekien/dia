import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'
import { MetaRepoPushResult, MetaRepoStateResult } from './contract'

/** Reads the meta repo's remote and branch. It reports every failure in its result. */
export const GetMetaRepo = Rpc.make('GetMetaRepo', { payload: {}, success: MetaRepoStateResult })

/** Sets the meta repo's remote to `url` and returns the new state, or why it was not set. */
export const SetMetaRemote = Rpc.make('SetMetaRemote', {
  payload: { url: Schema.String },
  success: MetaRepoStateResult
})

/**
 * Scans the commits the remote does not have and pushes the current branch when they hold no
 * secret. A resent call pushes nothing and returns the first attempt's outcome.
 */
export const PushMetaRepo = Rpc.make('PushMetaRepo', { payload: {}, success: MetaRepoPushResult })
