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
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { useEffect, useState } from 'react'

const HOST = 'dia-claude-code'

const INTERRUPTED =
  'The Claude Code adapter was reloaded during this change, so it may be partly applied.'

/** Where the latest change stands. */
export type ChangeState =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Running'; readonly change: ClaudePluginChange }
  | { readonly _tag: 'Done'; readonly message: string; readonly written: Scope | undefined }
  | { readonly _tag: 'Failed'; readonly message: string }
  | {
      readonly _tag: 'NeedsApproval'
      readonly change: ClaudePluginChange
      readonly command: string
      readonly sha256: string
    }

const IDLE: ChangeState = { _tag: 'Idle' }

const changeStateAtom = Atom.make<ChangeState>(IDLE).pipe(Atom.keepAlive)

const revisionAtom = Atom.make(0).pipe(Atom.keepAlive)

const catalogRevisionAtom = Atom.make(0).pipe(Atom.keepAlive)

interface Offered {
  readonly request: string | undefined
  readonly plugins: ReadonlyArray<AvailablePlugin> | undefined
  readonly error: string | undefined
}

const offeredAtom = Atom.make<Offered>({
  request: undefined,
  plugins: undefined,
  error: undefined
}).pipe(Atom.keepAlive)

const changesCatalog = (change: ClaudePluginChange): boolean =>
  change._tag === 'AddMarketplace' ||
  change._tag === 'RefreshMarketplace' ||
  change._tag === 'RemoveMarketplace'

const targetScope = (change: ClaudePluginChange): Scope | undefined => {
  if (!('target' in change)) return undefined
  switch (change.target._tag) {
    case 'UserTarget':
      return 'user'
    case 'ProjectTarget':
      return 'project'
    case 'LocalTarget':
      return 'local'
  }
}

/** The plugins and marketplaces seen from one directory, and the latest failure to read them. */
export interface Inventory {
  /** The last inventory read; `undefined` until the first one arrives. */
  readonly inventory: ClaudePluginInventory | undefined
  readonly error: string | undefined
  readonly loading: boolean
  /** Reads again, keeping the current inventory on screen meanwhile. */
  readonly refresh: () => void
}

/**
 * Reads the plugins and marketplaces seen from `directory`, again after every change made through
 * {@link usePluginChange}.
 */
export function useInventory(directory: string | undefined): Inventory {
  const revision = useAtomValue(revisionAtom)
  const setRevision = useAtomSet(revisionAtom)
  const request = `${revision}:${directory ?? ''}`
  const [answer, setAnswer] = useState<{
    readonly request: string | undefined
    readonly inventory: ClaudePluginInventory | undefined
    readonly error: string | undefined
  }>({ request: undefined, inventory: undefined, error: undefined })

  useEffect(() => {
    let current = true
    Effect.runFork(
      Effect.logDebug('Reading Claude Code plugins', { request }).pipe(
        Effect.andThen(
          callHost(HOST, ReadClaudePlugins, directory === undefined ? {} : { directory })
        ),
        Effect.matchEffect({
          onSuccess: (inventory) =>
            Effect.sync(() => {
              if (current) setAnswer({ request, inventory, error: undefined })
            }),
          onFailure: (error) =>
            Effect.logWarning('Could not read Claude Code plugins', { reason: error._tag }).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (!current) return
                  setAnswer((previous) => ({ ...previous, request, error: error.message }))
                })
              )
            )
        })
      )
    )
    return () => {
      current = false
    }
  }, [directory, request])

  return {
    inventory: answer.inventory,
    error: answer.error,
    loading: answer.request !== request,
    refresh: () => setRevision((value) => value + 1)
  }
}

/** The plugins the marketplaces offer, and the latest failure to list them. */
export interface Available {
  /** The last list read; `undefined` until the first one arrives. */
  readonly plugins: ReadonlyArray<AvailablePlugin> | undefined
  readonly error: string | undefined
  readonly loading: boolean
  /** Lists them again. */
  readonly refresh: () => void
}

/**
 * Lists what the marketplaces seen from `directory` offer. The list is kept between uses and read
 * again only after a marketplace change or a new `directory`, because reading it is slow.
 */
export function useAvailable(directory: string | undefined): Available {
  const revision = useAtomValue(catalogRevisionAtom)
  const setRevision = useAtomSet(catalogRevisionAtom)
  const offered = useAtomValue(offeredAtom)
  const setOffered = useAtomSet(offeredAtom)
  const request = `${revision}:${directory ?? ''}`
  const answered = offered.request === request

  useEffect(() => {
    if (answered) return
    Effect.runFork(
      Effect.logDebug('Listing the offered Claude Code plugins', { request }).pipe(
        Effect.andThen(
          callHost(HOST, ReadAvailableClaudePlugins, directory === undefined ? {} : { directory })
        ),
        Effect.matchEffect({
          onSuccess: (plugins) =>
            Effect.sync(() => setOffered({ request, plugins, error: undefined })),
          onFailure: (error) =>
            Effect.logWarning('Could not list the offered Claude Code plugins', {
              reason: error._tag
            }).pipe(
              Effect.andThen(
                Effect.sync(() =>
                  setOffered((previous) => ({ ...previous, request, error: error.message }))
                )
              )
            )
        })
      )
    )
  }, [answered, directory, request, setOffered])

  return {
    plugins: offered.plugins,
    error: offered.error,
    loading: !answered,
    refresh: () => setRevision((value) => value + 1)
  }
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
    const settle = (next: ChangeState) =>
      Effect.sync(() => {
        setState(next)
        setRevision((value) => value + 1)
        if (changesCatalog(change)) setCatalogRevision((value) => value + 1)
      })
    Effect.runFork(
      callHost(HOST, ChangeClaudePlugins, { change }).pipe(
        Effect.matchEffect({
          onSuccess: (result) =>
            settle(
              result._tag === 'Changed'
                ? {
                    _tag: 'Done',
                    message: result.message,
                    written: result.scope ?? targetScope(change)
                  }
                : {
                    _tag: 'NeedsApproval',
                    change,
                    command: result.command,
                    sha256: result.sha256
                  }
            ),
          onFailure: (error) =>
            Effect.logWarning('A Claude Code plugin change failed', {
              change: change._tag,
              reason: error._tag
            }).pipe(
              Effect.andThen(
                settle({
                  _tag: 'Failed',
                  message:
                    error._tag === 'PluginNotServing'
                      ? `${INTERRUPTED} ${error.message}`
                      : error.message
                })
              )
            )
        })
      )
    )
  }

  return { state, run, dismiss: () => setState(IDLE) }
}
