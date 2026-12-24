import { callHost } from '@dia/renderer-plugin'
import {
  type OptionField,
  ReadClaudePluginOptions,
  SaveClaudePluginOptions
} from '@dia-plugin/dia-claude-code/calls'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { Atom } from 'effect/reactivity'
import { useMemo, useState } from 'react'
import { HOST, type Read, readOf } from './host-reads'
import { changeStateAtom, type OptionsRequest, optionsRequestAtom, reloadAtom } from './state'

export type { OptionsRequest }

/** The request for one plugin's options that is open now, and how to open and close it. */
export function useOptionsRequest(): {
  readonly request: OptionsRequest | undefined
  readonly open: (request: OptionsRequest) => void
  readonly close: () => void
} {
  const request = useAtomValue(optionsRequestAtom)
  const set = useAtomSet(optionsRequestAtom)
  return { request, open: set, close: () => set(undefined) }
}

/** Reads the options of the plugin `request` names, each time the caller mounts. */
export function useOptions({
  plugin,
  directory
}: OptionsRequest): Read<ReadonlyArray<OptionField>> {
  const [attempt, setAttempt] = useState(0)
  const atom = useMemo(
    () =>
      Atom.make(
        callHost(HOST, ReadClaudePluginOptions, {
          plugin,
          ...(directory === undefined ? {} : { directory })
        }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning('Could not read plugin options', {
              plugin,
              attempt,
              reason: error._tag
            })
          )
        )
      ),
    [plugin, directory, attempt]
  )
  return readOf(useAtomValue(atom), () => setAttempt((value) => value + 1))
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
    const fail = (message: string) => Effect.sync(() => setState({ saving: false, error: message }))
    Effect.runFork(
      callHost(HOST, SaveClaudePluginOptions, {
        plugin,
        ...(directory === undefined ? {} : { directory }),
        values: Object.fromEntries(
          Object.entries(values).map(([key, value]) => [key, Redacted.make(value)])
        )
      }).pipe(
        Effect.matchEffect({
          onSuccess: () =>
            Effect.sync(() => {
              setState({ saving: false })
              setChange((current) =>
                current._tag === 'Running'
                  ? current
                  : {
                      _tag: 'Done',
                      message: `Saved the options for ${plugin}.`,
                      written: undefined
                    }
              )
              setReload({ _tag: 'Offered' })
              close((current) => (current?.plugin === plugin ? undefined : current))
            }),
          onFailure: (error) =>
            Effect.logWarning('Could not save plugin options', {
              plugin,
              reason: error._tag
            }).pipe(Effect.andThen(fail(error.message)))
        }),
        Effect.catchDefect((defect) =>
          Effect.logError('Saving plugin options could not be completed', { plugin }).pipe(
            Effect.andThen(fail(String(defect)))
          )
        )
      )
    )
  }

  return { saving: state.saving, error: state.error, save }
}
