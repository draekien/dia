import { callHost } from '@dia/renderer-plugin'
import {
  type AvailablePlugin,
  ChangeClaudePlugins,
  type ClaudePluginChange,
  type ClaudePluginInventory,
  ReadAvailableClaudePlugins,
  ReadClaudePlugins,
  type Scope
} from '@dia-plugin/dia-claude-code/calls'
import { RegistryContext, useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { Cause, Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { useContext, useEffect } from 'react'

const HOST = 'dia-claude-code'

const INTERRUPTED =
  'The Claude Code adapter was reloaded during this change, so it may be partly applied.'

/** Where the latest change stands. */
export type ChangeState =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Running'; readonly change: ClaudePluginChange }
  | Extract<ChangeOutcome, { readonly _tag: 'Done' | 'Failed' | 'NeedsApproval' }>

type ChangeOutcome =
  | { readonly _tag: 'Done'; readonly message: string; readonly written: Scope | undefined }
  | { readonly _tag: 'Failed'; readonly message: string }
  | {
      readonly _tag: 'NeedsApproval'
      /** The change to repeat once the user approves `command`. */
      readonly approved: ClaudePluginChange
      readonly command: string
    }

const changeStateAtom = Atom.make<ChangeState>({ _tag: 'Idle' }).pipe(Atom.keepAlive)

const revisionAtom = Atom.make(0).pipe(Atom.keepAlive)

const catalogRevisionAtom = Atom.make(0).pipe(Atom.keepAlive)

const payloadFor = (directory: string) => (directory === '' ? {} : { directory })

const inventoryAtom = Atom.family((directory: string) =>
  Atom.make((get) => {
    get(revisionAtom)
    return callHost(HOST, ReadClaudePlugins, payloadFor(directory)).pipe(
      Effect.tapError((error) =>
        Effect.logWarning('Could not read Claude Code plugins', { reason: error._tag })
      )
    )
  }).pipe(Atom.keepAlive)
)

const availableAtom = Atom.family((directory: string) =>
  Atom.make((get) => {
    get(catalogRevisionAtom)
    return callHost(HOST, ReadAvailableClaudePlugins, payloadFor(directory)).pipe(
      Effect.tapError((error) =>
        Effect.logWarning('Could not list the offered Claude Code plugins', { reason: error._tag })
      )
    )
  }).pipe(Atom.keepAlive)
)

const changesCatalog = (change: ClaudePluginChange): boolean =>
  change._tag === 'AddMarketplace' ||
  change._tag === 'RefreshMarketplace' ||
  change._tag === 'RemoveMarketplace'

/** Something read from the host, with the latest failure to read it. */
export interface Read<A> {
  /** The last value read; `undefined` until the first one arrives. */
  readonly value: A | undefined
  readonly error: string | undefined
  readonly loading: boolean
  /** Reads again, keeping the current value on screen meanwhile. */
  readonly refresh: () => void
}

const readOf = <A, E extends { readonly message: string }>(
  result: AsyncResult.AsyncResult<A, E>,
  refresh: () => void
): Read<A> => ({
  value: Option.getOrUndefined(AsyncResult.value(result)),
  error: AsyncResult.isFailure(result) ? (Cause.squash(result.cause) as E).message : undefined,
  loading: result.waiting,
  refresh
})

/**
 * Reads the installed plugins and marketplaces seen from `directory`: again on each use, and after
 * every change made through {@link usePluginChange}.
 */
export function useInventory(directory: string | undefined): Read<ClaudePluginInventory> {
  const registry = useContext(RegistryContext)
  const atom = inventoryAtom(directory ?? '')
  const result = useAtomValue(atom)

  useEffect(() => {
    if (!registry.get(atom).waiting) registry.refresh(atom)
  }, [registry, atom])

  return readOf(result, useAtomRefresh(atom))
}

/**
 * Lists what the marketplaces seen from `directory` offer. The list is kept between uses and read
 * again only after a marketplace change, because reading it is slow.
 */
export function useAvailable(directory: string | undefined): Read<ReadonlyArray<AvailablePlugin>> {
  const atom = availableAtom(directory ?? '')
  return readOf(useAtomValue(atom), useAtomRefresh(atom))
}

/** The latest change to Claude Code's plugins, shared by every tab. */
export interface PluginChange {
  readonly state: ChangeState
  /** Makes `change`; ignored while another one runs. */
  readonly run: (change: ClaudePluginChange) => void
  /** Forgets a finished, failed or unapproved change. */
  readonly dismiss: () => void
}

/** Makes changes to the user's plugins and marketplaces and reports how they ended. */
export function usePluginChange(): PluginChange {
  const state = useAtomValue(changeStateAtom)
  const setState = useAtomSet(changeStateAtom)
  const setRevision = useAtomSet(revisionAtom)
  const setCatalogRevision = useAtomSet(catalogRevisionAtom)

  const run = (change: ClaudePluginChange) => {
    if (state._tag === 'Running') return
    setState({ _tag: 'Running', change })
    const settle = (next: ChangeState, applied: boolean) =>
      Effect.sync(() => {
        setState(next)
        if (!applied) return
        setRevision((value) => value + 1)
        if (changesCatalog(change)) setCatalogRevision((value) => value + 1)
      })
    Effect.runFork(
      callHost(HOST, ChangeClaudePlugins, { change }).pipe(
        Effect.matchEffect({
          onSuccess: (result) => {
            if (result._tag === 'Changed') {
              return settle({ _tag: 'Done', message: result.message, written: result.scope }, true)
            }
            if (change._tag !== 'Install' && change._tag !== 'Update') {
              return settle(
                {
                  _tag: 'Failed',
                  message: `Claude Code needs approval to run this command, which dia cannot give for this change:\n${result.command}`
                },
                false
              )
            }
            return settle(
              {
                _tag: 'NeedsApproval',
                approved: { ...change, acceptedCommand: result.sha256 },
                command: result.command
              },
              false
            )
          },
          onFailure: (error) =>
            Effect.logWarning('A Claude Code plugin change failed', {
              change: change._tag,
              reason: error._tag
            }).pipe(
              Effect.andThen(
                settle(
                  {
                    _tag: 'Failed',
                    message:
                      error._tag === 'PluginNotServing'
                        ? `${INTERRUPTED} ${error.message}`
                        : error.message
                  },
                  true
                )
              )
            )
        }),
        Effect.catchDefect((defect) =>
          Effect.logError('A Claude Code plugin change could not be completed', {
            change: change._tag,
            defect
          }).pipe(Effect.andThen(settle({ _tag: 'Failed', message: String(defect) }, true)))
        )
      )
    )
  }

  const dismiss = () =>
    setState((current) => (current._tag === 'Running' ? current : { _tag: 'Idle' }))

  return { state, run, dismiss }
}
