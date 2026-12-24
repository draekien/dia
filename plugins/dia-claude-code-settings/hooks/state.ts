import type { ClaudePluginChange, Scope, SessionsReloaded } from '@dia-plugin/dia-claude-code/calls'
import { Atom } from 'effect/reactivity'

/** How a finished change ended. */
type ChangeOutcome =
  | { readonly _tag: 'Done'; readonly message: string; readonly written: Scope | undefined }
  | { readonly _tag: 'Failed'; readonly message: string }
  | {
      readonly _tag: 'NeedsApproval'
      /** The change to repeat once the user approves `command`. */
      readonly approved: ClaudePluginChange
      readonly command: string
    }

/** Where the latest change stands. */
export type ChangeState =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Running'; readonly change: ClaudePluginChange }
  | ChangeOutcome

/** Where reloading the running threads stands, once something has changed. */
export type ReloadState =
  | { readonly _tag: 'Offered' }
  | { readonly _tag: 'Running'; readonly outdated?: boolean }
  | { readonly _tag: 'Done'; readonly result: SessionsReloaded }
  | { readonly _tag: 'Failed'; readonly message: string }

/** The plugin whose options form is open, and the directory to read it from. */
export interface OptionsRequest {
  readonly plugin: string
  readonly directory: string | undefined
}

/** The reload state after something changed; a running reload is marked as not covering it. */
export const offerReload = (current: ReloadState | undefined): ReloadState =>
  current?._tag === 'Running' ? { _tag: 'Running', outdated: true } : { _tag: 'Offered' }

/** The latest change. Kept while no tab is mounted. */
export const changeStateAtom = Atom.make<ChangeState>({ _tag: 'Idle' }).pipe(Atom.keepAlive)

/** The reload offer; `undefined` until something changes. */
export const reloadAtom = Atom.make<ReloadState | undefined>(undefined).pipe(Atom.keepAlive)

/** The options form to show; `undefined` while none is open. */
export const optionsRequestAtom = Atom.make<OptionsRequest | undefined>(undefined).pipe(
  Atom.keepAlive
)
