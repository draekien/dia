import { useAtomValue } from '@effect/atom-react'
import { Option } from 'effect'
import { AsyncResult, type Atom } from 'effect/reactivity'
import type { CheckoutSyncStatus } from '../calls'

/** The atom `renderer.ts` makes over `FollowCheckoutSync`; `None` while the host entry is not serving. */
export type CheckoutSyncStatusAtom = Atom.Atom<
  AsyncResult.AsyncResult<Option.Option<CheckoutSyncStatus>, unknown>
>

/**
 * The checkout sync status `statusAtom` holds, or `undefined` before the first value arrives and
 * while the host entry is not serving.
 */
export const useCheckoutSyncStatus = (
  statusAtom: CheckoutSyncStatusAtom
): CheckoutSyncStatus | undefined => {
  const result = useAtomValue(statusAtom)
  return AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
}
