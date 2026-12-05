import { Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'

const storedProjectsFolderAtom = Atom.make(
  Effect.promise(() => window.dia.getProjectsFolder()).pipe(
    Effect.tap((folder) => Effect.logDebug('Loaded the projects folder', { folder }))
  )
).pipe(Atom.keepAlive)

const chosenProjectsFolderAtom = Atom.make(Option.none<string | null>()).pipe(Atom.keepAlive)

/**
 * The folder the Add project picker opens in, or `null` when none is set. Reads `null` until the
 * stored value loads. Set a path to store it, or `null` to clear it. Read with
 * `useAtomValue(projectsFolderAtom)`, set with `useAtomSet(projectsFolderAtom)`.
 */
export const projectsFolderAtom = Atom.writable(
  (get): string | null =>
    Option.getOrElse(get(chosenProjectsFolderAtom), () =>
      AsyncResult.getOrElse(get(storedProjectsFolderAtom), () => null)
    ),
  (ctx, folder: string | null) => {
    ctx.set(chosenProjectsFolderAtom, Option.some(folder))
    void (
      folder === null ? window.dia.clearProjectsFolder() : window.dia.setProjectsFolder(folder)
    ).catch((cause: unknown) =>
      Effect.runSync(Effect.logWarning('Could not store the projects folder', { folder, cause }))
    )
  }
).pipe(Atom.keepAlive)
