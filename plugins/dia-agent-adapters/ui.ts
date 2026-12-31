import { ServiceKey } from '@dia/plugin'
import type { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import type { ComponentType } from 'react'
import type { AdapterSummary } from './calls'
import type {
  AdapterStatus,
  ModelCatalogState,
  ModelPreferences,
  PermissionModeOption
} from './models'
import type { PermissionMode } from './session'

/**
 * A change to the model preferences: the defaults new agents start with, or one model of one
 * adapter marked favourite or hidden (`preference: null` clears the mark).
 */
export type PreferencesChange =
  | { readonly defaults: ModelPreferences.AgentDefaults }
  | {
      readonly adapter: string
      readonly model: string
      readonly preference: ModelPreferences.ModelPreference | null
    }

/**
 * Adapter state and controls for a renderer plugin. Read an atom with
 * `useServiceAtom(AgentAdaptersUiKey, (ui) => ui.status(adapter), undefined)`. `adapter` is an
 * adapter id, the adapter plugin's name. Each atom keeps its last value while the Host does not
 * serve it.
 */
export interface AgentAdaptersUi {
  /** The registered adapters ordered by label then id; empty until the first list arrives. */
  readonly adapters: Atom.Atom<ReadonlyArray<AdapterSummary>>
  /** The install status of `adapter`; `undefined` until the first one arrives. */
  readonly status: (adapter: string) => Atom.Atom<AdapterStatus | undefined>
  /** The model list of `adapter`; `undefined` until the first one arrives. */
  readonly models: (adapter: string) => Atom.Atom<ModelCatalogState | undefined>
  /**
   * The defaults new agents start with, and the favourite and hidden models of `adapter` alone;
   * `undefined` until they arrive. For several adapters read {@link modelPreferencesAtom}.
   */
  readonly preferences: (
    adapter: string
  ) => Atom.Atom<ModelPreferences.ModelPreferences | undefined>
  /**
   * The permission modes the settings of `adapter` turn off for an agent working in `cwd`, read
   * again each time the atom is next used after every reader let go of it. Empty until the answer
   * arrives, and when it cannot be read.
   */
  readonly disabledPermissionModes: (
    adapter: string,
    cwd: string
  ) => Atom.Atom<ReadonlyArray<PermissionMode>>
  /**
   * Stores `change`. Fails with `LastVisibleModel` when hiding the model would leave none visible;
   * any other failure is logged and the effect succeeds.
   */
  readonly setPreferences: (
    change: PreferencesChange
  ) => Effect.Effect<void, ModelPreferences.LastVisibleModel>
  /**
   * The items of a permission-mode `Select`, one per option, each showing its label over its
   * description. The item text includes the description, so give the `SelectValue` the label
   * (`permissionModeLabel`) as its children.
   */
  readonly PermissionModeItems: ComponentType<{
    readonly options: ReadonlyArray<PermissionModeOption<PermissionMode>>
  }>
}

/** The {@link AgentAdaptersUi} the agent adapters plugin provides in the renderer. */
export const AgentAdaptersUiKey = ServiceKey.make(
  'agentAdaptersUi',
  (value: unknown): value is AgentAdaptersUi =>
    typeof value === 'object' && value !== null && 'adapters' in value && 'setPreferences' in value
)

/** What a reader shows as {@link AgentAdaptersUi.adapters} while the plugin is not loaded. */
export const NO_ADAPTERS: ReadonlyArray<AdapterSummary> = []

/** What a reader shows as the model catalogs while the plugin is not loaded. */
export const NO_CATALOGS: ReadonlyMap<string, ModelCatalogState> = new Map()

/** What a reader uses as the disabled permission modes while the plugin is not loaded. */
export const NO_PERMISSION_MODES: ReadonlyArray<PermissionMode> = []

const memoized = <A>(
  make: (ui: AgentAdaptersUi, ids: ReadonlyArray<string>) => Atom.Atom<A>
): ((ui: AgentAdaptersUi, ids: ReadonlyArray<string>) => Atom.Atom<A>) => {
  const families = new WeakMap<AgentAdaptersUi, (key: string) => Atom.Atom<A>>()
  return (ui, ids) => {
    let family = families.get(ui)
    if (family === undefined) {
      family = Atom.family((key: string) => make(ui, JSON.parse(key) as ReadonlyArray<string>))
      families.set(ui, family)
    }
    return family(JSON.stringify(ids))
  }
}

/**
 * The model lists of the adapters `ids`, keyed by adapter id; an adapter whose first list has not
 * arrived has no entry. Gives the same atom for the same `ui` and ids.
 */
export const modelCatalogsAtom = memoized<ReadonlyMap<string, ModelCatalogState>>((ui, ids) =>
  Atom.make((get) => {
    const catalogs = new Map<string, ModelCatalogState>()
    for (const id of ids) {
      const state = get(ui.models(id))
      if (state !== undefined) catalogs.set(id, state)
    }
    return catalogs
  })
)

/**
 * The defaults new agents start with, and the favourite and hidden models of the adapters `ids`;
 * `undefined` until they arrive, and while `ids` is empty. Gives the same atom for the same `ui`
 * and ids.
 */
export const modelPreferencesAtom = memoized<ModelPreferences.ModelPreferences | undefined>(
  (ui, ids) =>
    Atom.make((get) => {
      let merged: ModelPreferences.ModelPreferences | undefined
      for (const id of ids) {
        const preferences = get(ui.preferences(id))
        if (preferences === undefined) continue
        merged = {
          defaults: preferences.defaults,
          adapters: { ...merged?.adapters, ...preferences.adapters }
        }
      }
      return merged
    })
)
