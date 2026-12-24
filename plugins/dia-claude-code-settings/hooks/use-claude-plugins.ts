import { callHost } from '@dia/renderer-plugin'
import {
  type AvailablePlugin,
  ChangeClaudePlugins,
  type ClaudePluginChange,
  type ClaudePluginInventory,
  directoryOf,
  type Install,
  ReadAvailableClaudePlugins,
  ReadClaudePluginOptions,
  ReadClaudePlugins,
  ReloadClaudeSessions
} from '@dia-plugin/dia-claude-code/calls'
import { RegistryContext, useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'
import { useContext, useEffect } from 'react'
import { HOST, payloadFor, type Read, readOf, runHostCall } from './host-reads'
import {
  type ChangeState,
  changeStateAtom,
  offerReload,
  optionsRequestAtom,
  type ReloadState,
  reloadAtom
} from './state'

const INTERRUPTED =
  'The Claude Code adapter was reloaded during this change, so it may be partly applied.'

const revisionAtom = Atom.make(0).pipe(Atom.keepAlive)

const catalogRevisionAtom = Atom.make(0).pipe(Atom.keepAlive)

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
  const setReload = useAtomSet(reloadAtom)
  const openOptions = useAtomSet(optionsRequestAtom)
  const setRevision = useAtomSet(revisionAtom)
  const setCatalogRevision = useAtomSet(catalogRevisionAtom)

  const askForRequiredOptions = ({ plugin, target }: typeof Install.Type) => {
    const directory = directoryOf(target)
    return callHost(HOST, ReadClaudePluginOptions, { plugin, ...payloadFor(directory) }).pipe(
      Effect.flatMap((fields) =>
        Effect.sync(() => {
          if (fields.some((field) => field.required && !field.configured)) {
            openOptions((current) => current ?? { plugin, directory })
          }
        })
      ),
      Effect.catch((error) =>
        Effect.logWarning('Could not check the options of an installed plugin', {
          plugin,
          reason: error._tag
        }).pipe(
          Effect.andThen(
            Effect.sync(() =>
              setState((current) =>
                current._tag === 'Done'
                  ? {
                      ...current,
                      message: `${current.message} Could not check whether ${plugin} needs options.`
                    }
                  : current
              )
            )
          )
        )
      )
    )
  }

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
              setReload(offerReload)
              const done = settle(
                { _tag: 'Done', message: result.message, written: result.scope },
                true
              )
              if (change._tag !== 'Install') return done
              return done.pipe(Effect.andThen(askForRequiredOptions(change)))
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

/** Reloading the plugins of running threads; `state` is `undefined` until something changes. */
export function useReload(): {
  readonly state: ReloadState | undefined
  readonly reload: () => void
} {
  const state = useAtomValue(reloadAtom)
  const setState = useAtomSet(reloadAtom)

  const reload = () => {
    if (state?._tag === 'Running') return
    setState({ _tag: 'Running' })
    runHostCall('Reloading running threads', callHost(HOST, ReloadClaudeSessions, undefined), {
      onSuccess: (result) =>
        setState((current) =>
          current?._tag === 'Running' && current.outdated
            ? { _tag: 'Offered' }
            : { _tag: 'Done', result }
        ),
      onFailure: (message) => setState({ _tag: 'Failed', message })
    })
  }

  return { state, reload }
}
