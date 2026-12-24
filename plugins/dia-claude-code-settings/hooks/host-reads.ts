import { Cause, Effect, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'

/** The plugin whose host entry serves every call of these tabs. */
export const HOST = 'dia-claude-code'

/** The part of a call's payload that names `directory`; empty without one. */
export const payloadFor = (directory: string | undefined) =>
  directory === undefined || directory === '' ? {} : { directory }

/**
 * Runs `call` in the background. Exactly one of `onSuccess` and `onFailure` receives how it
 * ended; a failure or defect is logged under `action` and reaches `onFailure` as its message.
 */
export const runHostCall = <A, E extends { readonly _tag: string; readonly message: string }>(
  action: string,
  call: Effect.Effect<A, E>,
  {
    onSuccess,
    onFailure
  }: {
    readonly onSuccess: (value: A) => void
    readonly onFailure: (message: string) => void
  }
): void => {
  Effect.runFork(
    call.pipe(
      Effect.matchEffect({
        onSuccess: (value) => Effect.sync(() => onSuccess(value)),
        onFailure: (error) =>
          Effect.logWarning(`${action} failed`, { reason: error._tag }).pipe(
            Effect.andThen(Effect.sync(() => onFailure(error.message)))
          )
      }),
      Effect.catchDefect((defect) =>
        Effect.logError(`${action} could not be completed`, { defect }).pipe(
          Effect.andThen(Effect.sync(() => onFailure(String(defect))))
        )
      )
    )
  )
}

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
