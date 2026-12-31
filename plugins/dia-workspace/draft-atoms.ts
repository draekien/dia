import { Effect, Option, Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { Draft, ThreadTarget } from './drafts'

const DRAFTS_KEY = 'dia.drafts'
const LAST_TARGET_KEY = 'dia.drafts.lastTarget'

const log = (message: string, annotations?: Record<string, unknown>): void =>
  Effect.runSync(Effect.logDebug(message, annotations))

const decodeDrafts = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Draft)))
const decodeTarget = Schema.decodeUnknownOption(Schema.fromJsonString(ThreadTarget))

const storedDrafts = (): ReadonlyArray<Draft> =>
  Option.getOrElse(decodeDrafts(localStorage.getItem(DRAFTS_KEY) ?? '[]'), () => [])

/**
 * Creates the draft atoms over `localStorage`. `drafts` is every saved draft, oldest first;
 * `lastTarget` is the target of the last thread the user sent, or null before the first. Set either
 * to replace and persist its value.
 */
export const makeDraftAtoms = () => {
  const chosenDrafts = Atom.make<ReadonlyArray<Draft> | null>(null).pipe(Atom.keepAlive)
  const chosenLastTarget = Atom.make<Option.Option<ThreadTarget | null>>(Option.none()).pipe(
    Atom.keepAlive
  )
  return {
    drafts: Atom.writable(
      (get): ReadonlyArray<Draft> => get(chosenDrafts) ?? storedDrafts(),
      (ctx, drafts: ReadonlyArray<Draft>) => {
        ctx.set(chosenDrafts, drafts)
        localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts))
      }
    ).pipe(Atom.keepAlive),
    lastTarget: Atom.writable(
      (get): ThreadTarget | null =>
        Option.getOrElse(get(chosenLastTarget), () =>
          Option.getOrNull(decodeTarget(localStorage.getItem(LAST_TARGET_KEY) ?? ''))
        ),
      (ctx, target: ThreadTarget | null) => {
        ctx.set(chosenLastTarget, Option.some(target))
        localStorage.setItem(LAST_TARGET_KEY, JSON.stringify(target))
        log('Saved the last thread target', { target })
      }
    ).pipe(Atom.keepAlive)
  }
}
