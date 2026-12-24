import { callHost } from '@dia/renderer-plugin'
import {
  type OptionField,
  ReadClaudePluginOptions,
  SaveClaudePluginOptions
} from '@dia-plugin/dia-claude-code/calls'
import { useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { Atom } from 'effect/reactivity'
import { useEffect, useMemo, useRef, useState } from 'react'
import { HOST, payloadFor, type Read, readOf, runHostCall } from './host-reads'
import {
  changeStateAtom,
  type OptionsRequest,
  offerReload,
  optionsRequestAtom,
  reloadAtom
} from './state'

/** Opens the options form of one plugin, without re-rendering the caller when a form opens. */
export function useOpenOptions(): (request: OptionsRequest) => void {
  return useAtomSet(optionsRequestAtom)
}

/** The request for one plugin's options that is open now, and how to close it. */
export function useOptionsRequest(): {
  readonly request: OptionsRequest | undefined
  readonly close: () => void
} {
  const request = useAtomValue(optionsRequestAtom)
  const set = useAtomSet(optionsRequestAtom)
  return { request, close: () => set(undefined) }
}

/** Reads the options of the plugin `request` names, each time the caller mounts. */
export function useOptions({
  plugin,
  directory
}: OptionsRequest): Read<ReadonlyArray<OptionField>> {
  const atom = useMemo(
    () =>
      Atom.make(
        callHost(HOST, ReadClaudePluginOptions, { plugin, ...payloadFor(directory) }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning('Could not read plugin options', { plugin, reason: error._tag })
          )
        )
      ),
    [plugin, directory]
  )
  return readOf(useAtomValue(atom), useAtomRefresh(atom))
}

/**
 * Saves edited option values for the plugin `request` names. A success closes the request and
 * offers to reload running threads; a failure leaves it open with `error` set. If the caller has
 * unmounted by then, no request is closed and a failure is reported as the latest change.
 */
export function useSaveOptions({ plugin, directory }: OptionsRequest): {
  readonly saving: boolean
  readonly error: string | undefined
  readonly save: (values: Readonly<Record<string, string>>) => void
} {
  const [state, setState] = useState<{ readonly saving: boolean; readonly error?: string }>({
    saving: false
  })
  const setChange = useAtomSet(changeStateAtom)
  const setReload = useAtomSet(reloadAtom)
  const close = useAtomSet(optionsRequestAtom)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const save = (values: Readonly<Record<string, string>>) => {
    setState({ saving: true })
    const call = callHost(HOST, SaveClaudePluginOptions, {
      plugin,
      ...payloadFor(directory),
      values: Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, Redacted.make(value)])
      )
    })
    runHostCall('Saving plugin options', call, {
      onSuccess: () => {
        setState({ saving: false })
        setChange((current) =>
          current._tag === 'Running'
            ? current
            : { _tag: 'Done', message: `Saved the options for ${plugin}.`, written: undefined }
        )
        setReload(offerReload)
        if (mounted.current) close(undefined)
      },
      onFailure: (message) => {
        if (mounted.current) {
          setState({ saving: false, error: message })
          return
        }
        setChange((current) =>
          current._tag === 'Running'
            ? current
            : { _tag: 'Failed', message: `Could not save the options for ${plugin}. ${message}` }
        )
      }
    })
  }

  return { saving: state.saving, error: state.error, save }
}
