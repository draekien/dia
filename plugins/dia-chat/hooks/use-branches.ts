import { callHost } from '@dia/renderer-plugin'
import { type BranchList, ReadBranches } from '@dia-plugin/dia-git/calls'
import { Effect, Result } from 'effect'
import { useEffect, useState } from 'react'

/** The branches of a checkout: loading, read, or why they could not be read. */
export type Branches =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Loaded'; readonly list: BranchList }
  | { readonly _tag: 'Failed'; readonly reason: string }

const LOADING: Branches = { _tag: 'Loading' }

/** The text shown for a dia-git failure: its `reason` when it has one, otherwise its `message`. */
export const failureText = (failure: { readonly reason: string } | { readonly message: string }) =>
  'reason' in failure ? failure.reason : failure.message

const readBranches = (directory: string) =>
  callHost('dia-git', ReadBranches, { directory }).pipe(
    Effect.mapError(failureText),
    Effect.tapError((reason) =>
      Effect.logWarning('Could not read branches', { directory, reason })
    ),
    Effect.result,
    Effect.runPromise
  )

/**
 * Reads the branches of the git checkout at `directory` through dia-git, again when it changes;
 * reads nothing and stays `Loading` while `directory` is null. Returns the branches and a function
 * that replaces them with a list read elsewhere (the list a branch switch returns).
 */
export function useBranches(directory: string | null) {
  const [read, setRead] = useState<{ readonly directory: string; readonly branches: Branches }>()
  useEffect(() => {
    if (directory === null) return
    let current = true
    void readBranches(directory).then((result) => {
      if (!current) return
      setRead({
        directory,
        branches: Result.isSuccess(result)
          ? { _tag: 'Loaded', list: result.success }
          : { _tag: 'Failed', reason: result.failure }
      })
    })
    return () => {
      current = false
    }
  }, [directory])
  const branches = read?.directory === directory ? read.branches : LOADING
  const loaded = (list: BranchList) => {
    if (directory !== null) setRead({ directory, branches: { _tag: 'Loaded', list } })
  }
  return [branches, loaded] as const
}
