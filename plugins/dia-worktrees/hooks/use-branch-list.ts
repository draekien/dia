import { callHost } from '@dia/renderer-plugin'
import { type BranchList, ReadBranches } from '@dia-plugin/dia-git/calls'
import { Effect, Result } from 'effect'
import { useEffect, useState } from 'react'

/** The branches of the repository at a directory, while they load, or why they could not be read. */
export type BranchListState =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Loaded'; readonly list: BranchList }
  | { readonly _tag: 'Failed'; readonly reason: string }

const LOADING: BranchListState = { _tag: 'Loading' }

const readBranches = (directory: string) =>
  callHost('dia-git', ReadBranches, { directory }).pipe(
    Effect.mapError((failure) => ('reason' in failure ? failure.reason : failure.message)),
    Effect.tapError((reason) =>
      Effect.logWarning('Could not read branches for the worktree base picker', {
        directory,
        reason
      })
    ),
    Effect.result,
    Effect.runPromise
  )

/** Reads the branches of the git repository at `directory` through dia-git, again when it changes. */
export function useBranchList(directory: string): BranchListState {
  const [read, setRead] = useState<{
    readonly directory: string
    readonly state: BranchListState
  }>()
  useEffect(() => {
    let current = true
    void readBranches(directory).then((result) => {
      if (!current) return
      setRead({
        directory,
        state: Result.isSuccess(result)
          ? { _tag: 'Loaded', list: result.success }
          : { _tag: 'Failed', reason: result.failure }
      })
    })
    return () => {
      current = false
    }
  }, [directory])
  return read?.directory === directory ? read.state : LOADING
}
