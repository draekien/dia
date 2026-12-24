import { callHost } from '@dia/renderer-plugin'
import {
  type OptionField,
  ReadClaudePluginOptions,
  SaveClaudePluginOptions
} from '@dia-plugin/dia-claude-code/calls'
import { useAtomRefresh, useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { Atom } from 'effect/reactivity'
import { useMemo, useState } from 'react'
import { HOST, payloadFor, type Read, readOf, runHostCall } from './host-reads'
import { changeStateAtom, type OptionsRequest, optionsRequestAtom, reloadAtom } from './state'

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
 * offers to reload running threads; a failure leaves it open with `error` set.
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
        setReload({ _tag: 'Offered' })
        close((current) => (current?.plugin === plugin ? undefined : current))
      },
      onFailure: (message) => setState({ saving: false, error: message })
    })
  }

  return { saving: state.saving, error: state.error, save }
}
