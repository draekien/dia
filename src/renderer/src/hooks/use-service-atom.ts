import { useAtomValue } from '@effect/atom-react'
import type { ServiceKey } from '@shared/plugin/api'
import { Atom } from 'effect/reactivity'
import { useMemo } from 'react'
import { useProvided } from '../lib/slots'

/**
 * `atomOf(service)`'s value while a plugin provides `key`, else `absent`. `atomOf` must return the
 * same atom for the same service and arguments; an atom with a parameter is an `Atom.family` member.
 */
export function useServiceAtom<S, A>(
  key: ServiceKey<S>,
  atomOf: (service: S) => Atom.Atom<A>,
  absent: A
): A {
  const service = useProvided(key)
  const absentAtom = useMemo(() => Atom.readable(() => absent), [absent])
  return useAtomValue(service === undefined ? absentAtom : atomOf(service))
}
