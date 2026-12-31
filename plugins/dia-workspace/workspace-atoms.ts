import { Uuid } from '@dia/plugin'
import { Option, Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { makeDraftAtoms } from './draft-atoms'
import type { WorkspaceProblem } from './problem'
import { NewThreadForm, OpenPage, type View, viewOf } from './view'
import type { Workspace } from './workspace'

const NEW_THREAD_KEY = 'dia.view.newThread'
const OPEN_PAGE_KEY = 'dia.view.page'

/**
 * The draft the new-thread page edits when no tab, page or new-thread page is open; one id for the
 * whole session, so text typed there is kept while the user looks at other tabs.
 */
// @effect-diagnostics-next-line cryptoRandomUUID:off -- a module constant outside any Effect; the id only has to be unique.
export const FALLBACK_DRAFT_ID = Uuid.make(crypto.randomUUID())

const sessionAtom = <A, I>(key: string, schema: Schema.Codec<A, I>) => {
  const json = Schema.fromJsonString(schema)
  const decode = Schema.decodeUnknownOption(json)
  const encode = Schema.encodeSync(json)
  const chosen = Atom.make(Option.none<Option.Option<A>>()).pipe(Atom.keepAlive)
  return Atom.writable(
    (get): Option.Option<A> =>
      Option.getOrElse(get(chosen), () => decode(sessionStorage.getItem(key) ?? '')),
    (ctx, value: Option.Option<A>) => {
      ctx.set(chosen, Option.some(value))
      if (Option.isSome(value)) sessionStorage.setItem(key, encode(value.value))
      else sessionStorage.removeItem(key)
    }
  ).pipe(Atom.keepAlive)
}

/**
 * Creates the renderer state of the workspace. `workspace` and `view` are `undefined` until the
 * first workspace arrives; set `workspace` with what the Host sends. `newThreadForm` and `openPage`
 * are kept in `sessionStorage`, so atoms created again read what was open. `problems` and
 * `saveProblem` hold what the Host reports. `projectsFolder` is `null` until
 * `chosenProjectsFolder` holds a folder. Call once per load of the plugin.
 */
export const makeWorkspaceAtoms = () => {
  const workspace = Atom.make<Workspace | undefined>(undefined).pipe(Atom.keepAlive)
  const newThreadForm = sessionAtom(NEW_THREAD_KEY, NewThreadForm)
  const openPage = sessionAtom(OPEN_PAGE_KEY, OpenPage)
  const chosenProjectsFolder = Atom.make(Option.none<string | null>()).pipe(Atom.keepAlive)
  return {
    ...makeDraftAtoms(),
    workspace,
    newThreadForm,
    openPage,
    view: Atom.make((get): View | undefined =>
      viewOf(
        Option.fromUndefinedOr(get(workspace)),
        get(newThreadForm),
        get(openPage),
        FALLBACK_DRAFT_ID
      )
    ).pipe(Atom.keepAlive),
    chosenProjectsFolder,
    projectsFolder: Atom.make((get): string | null =>
      Option.getOrNull(get(chosenProjectsFolder))
    ).pipe(Atom.keepAlive),
    problems: Atom.make<ReadonlyArray<WorkspaceProblem>>([]).pipe(Atom.keepAlive),
    saveProblem: Atom.make<string | null>(null).pipe(Atom.keepAlive)
  }
}

/** The atoms {@link makeWorkspaceAtoms} creates. */
export type WorkspaceAtoms = ReturnType<typeof makeWorkspaceAtoms>
