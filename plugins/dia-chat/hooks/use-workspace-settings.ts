import { followHost } from '@dia/renderer-plugin'
import {
  DEFAULT_WORKSPACE_SETTINGS,
  FollowWorkspaceSettings,
  WORKTREES_PLUGIN,
  type WorkspaceSettings
} from '@dia-plugin/dia-worktrees/calls'
import { useAtomValue } from '@effect/atom-react'
import { Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'

const workspaceSettingsAtom = Atom.make(followHost(WORKTREES_PLUGIN, FollowWorkspaceSettings, {}))

/**
 * The saved new-thread workspace settings of dia-worktrees, following each change. Returns
 * `undefined` until the Host answers, and `DEFAULT_WORKSPACE_SETTINGS` (every new thread in the
 * checkout) while dia-worktrees is not serving.
 */
export function useWorkspaceSettings(): WorkspaceSettings | undefined {
  const result = useAtomValue(workspaceSettingsAtom)
  return AsyncResult.isSuccess(result)
    ? Option.getOrElse(result.value, () => DEFAULT_WORKSPACE_SETTINGS)
    : undefined
}
