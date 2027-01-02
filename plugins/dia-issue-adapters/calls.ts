import { ProjectId } from '@dia-plugin/dia-workspace/project'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'
import { AdapterListing, IssueLookup } from './issue'

/**
 * The open issues of the project's directory from every adapter that serves it: the current
 * listings, then every change. An unknown `projectId` gives an empty list. The stream follows the
 * project when its directory changes.
 */
export const FollowProjectIssues = Rpc.make('FollowProjectIssues', {
  payload: { projectId: ProjectId },
  success: Schema.Array(AdapterListing),
  stream: true
})

/** Reads the project's issue lists again now and returns when the read ends. An unknown `projectId` does nothing. */
export const RefreshProjectIssues = Rpc.make('RefreshProjectIssues', {
  payload: { projectId: ProjectId }
})

/**
 * One issue in full. `adapter` is the `adapter` field of an {@link AdapterListing} and `id` the
 * `id` of one of its issues. `Unavailable` with `project not found` for an unknown `projectId`.
 */
export const GetProjectIssue = Rpc.make('GetProjectIssue', {
  payload: { projectId: ProjectId, adapter: Schema.String, id: Schema.String },
  success: IssueLookup
})
