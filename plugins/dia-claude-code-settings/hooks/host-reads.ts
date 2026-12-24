import { Cause, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'

/** The plugin whose host entry serves every call of these tabs. */
export const HOST = 'dia-claude-code'

/** Something read from the host, with the latest failure to read it. */
export interface Read<A> {
  /** The last value read; `undefined` until the first one arrives. */
  readonly value: A | undefined
  readonly error: string | undefined
  readonly loading: boolean
  /** Reads again, keeping the current value on screen meanwhile. */
  readonly refresh: () => void
}

/** The {@link Read} view of `result`, which `refresh` reads again. */
export const readOf = <A, E extends { readonly message: string }>(
  result: AsyncResult.AsyncResult<A, E>,
  refresh: () => void
): Read<A> => ({
  value: Option.getOrUndefined(AsyncResult.value(result)),
  error: AsyncResult.isFailure(result) ? (Cause.squash(result.cause) as E).message : undefined,
  loading: result.waiting,
  refresh
})
