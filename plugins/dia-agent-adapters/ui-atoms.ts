import { callHostWhenServed, followHost } from '@dia/renderer-plugin'
import type { AgentAdaptersUi } from '@dia-plugin/dia-agent-adapters/ui'
import {
  FollowModelPreferences,
  SetAgentDefaults,
  SetModelPreference
} from '@dia-plugin/dia-runs/calls'
import { Effect, Option, Stream } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import type { Rpc } from 'effect/rpc'
import {
  type AdapterSummary,
  FollowAdapterStatus,
  FollowAdapters,
  FollowModels,
  GetDisabledPermissionModes
} from './calls'
import { PermissionModeItems } from './permission-mode-items'

const PLUGIN = 'dia-agent-adapters'
const RUNS_PLUGIN = 'dia-runs'
const NO_ADAPTERS: ReadonlyArray<AdapterSummary> = []

const followed = <R extends Rpc.AnyWithProps>(
  plugin: string,
  rpc: R,
  payload: Rpc.PayloadConstructor<R>
) =>
  followHost(plugin, rpc, payload).pipe(
    Stream.filter(Option.isSome),
    Stream.map((served) => served.value),
    Stream.tapError((error) =>
      Effect.logWarning('Stopped following adapter state', { plugin, tag: rpc._tag, error })
    )
  )

const latest = <A, E>(stream: Stream.Stream<A, E>): Atom.Atom<A | undefined> =>
  Atom.map(Atom.make(stream), (result) => Option.getOrUndefined(AsyncResult.value(result)))

const setPreferences: AgentAdaptersUi['setPreferences'] = (change) =>
  ('defaults' in change
    ? callHostWhenServed(RUNS_PLUGIN, SetAgentDefaults, change)
    : callHostWhenServed(RUNS_PLUGIN, SetModelPreference, change)
  ).pipe(
    Effect.catchTag(['PluginNotServing', 'PluginCallInvalid'], (error) =>
      Effect.logWarning('Could not store the model preferences', { reason: error._tag })
    )
  )

/**
 * Makes the adapter state and controls the `dia-agent-adapters` renderer entry provides under
 * `AgentAdaptersUiKey`. Call it once per entry, so every consumer reads the same atoms.
 */
export const makeAgentAdaptersUi = (): AgentAdaptersUi => {
  const storedPreferences = latest(followed(RUNS_PLUGIN, FollowModelPreferences, {}))
  const disabled = Atom.family((key: string) => {
    const [adapter, cwd] = JSON.parse(key) as [string, string]
    const read = Atom.make(
      callHostWhenServed(PLUGIN, GetDisabledPermissionModes, { adapter, cwd }).pipe(
        Effect.tapError((error) =>
          Effect.logWarning('Could not read the disabled permission modes', {
            adapter,
            reason: error._tag
          })
        )
      )
    )
    return Atom.map(read, (result) => AsyncResult.getOrElse(result, () => []))
  })
  const adapters = latest(followed(PLUGIN, FollowAdapters, {}))

  return {
    adapters: Atom.map(adapters, (list) => list ?? NO_ADAPTERS),
    status: Atom.family((adapter: string) =>
      Atom.map(
        latest(followed(PLUGIN, FollowAdapterStatus, { adapter })),
        (snapshot) => snapshot?.status
      )
    ),
    models: Atom.family((adapter: string) =>
      Atom.map(latest(followed(PLUGIN, FollowModels, { adapter })), (snapshot) => snapshot?.state)
    ),
    preferences: Atom.family((adapter: string) =>
      Atom.map(storedPreferences, (snapshot) => {
        if (snapshot === undefined) return undefined
        const { defaults, adapters: all } = snapshot.preferences
        const own = all[adapter]
        return { defaults, adapters: own === undefined ? {} : { [adapter]: own } }
      })
    ),
    disabledPermissionModes: (adapter, cwd) => disabled(JSON.stringify([adapter, cwd])),
    setPreferences,
    PermissionModeItems
  }
}
