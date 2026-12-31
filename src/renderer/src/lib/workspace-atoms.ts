import { scheduleTask } from '@effect/atom-react'
import type { Workspace } from '@shared/domain/project'
import { DEFAULT_TRANSCRIPT_WIDTH, type TranscriptWidth } from '@shared/domain/transcript-width'
import { Uuid } from '@shared/domain/uuid'
import { Effect, Option, Queue, Stream, SubscriptionRef } from 'effect'
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity'
import { draftsAtom, draftsSentTo, lastTargetAtom } from './drafts'
import {
  closesNewThreadForm,
  closesOpenPage,
  type NewThreadForm,
  type OpenPage,
  type View,
  viewOf
} from './view'

/**
 * The atom registry the whole renderer shares. `main.tsx` provides it to React through
 * `RegistryContext`; code outside React (plugin actions) reads and writes atoms through it.
 */
export const appRegistry = AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 })

const fromListener = <A>(listen: (push: (value: A) => void) => () => void): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => listen((value) => Queue.offerUnsafe(queue, value))),
      (unsubscribe) => Effect.sync(unsubscribe)
    )
  )

/**
 * The open new-thread page, or `None`. Set it to open or close the page; it also closes when the
 * workspace shows a tab other than the one visible when it opened.
 */
export const newThreadFormAtom = Atom.make<Option.Option<NewThreadForm>>(Option.none()).pipe(
  Atom.keepAlive
)

/**
 * The draft the new-thread page edits when no tab, page or new-thread page is open; one id for the
 * whole session, so text typed there is kept while the user looks at other tabs.
 */
// @effect-diagnostics-next-line cryptoRandomUUID:off -- a module constant outside any Effect; the id only has to be unique.
export const FALLBACK_DRAFT_ID = Uuid.make(crypto.randomUUID())

/**
 * The open page, or `None`. Set it through `actions.openPage`; it also closes when the workspace
 * shows a tab other than the one visible before it opened, or when its plugin removes the page.
 */
export const openPageAtom = Atom.make<Option.Option<OpenPage>>(Option.none()).pipe(Atom.keepAlive)

/** Selects `workspace`'s visible tab again, so the Host resumes its session; nothing without one. */
export const resumeVisibleTab = (workspace: Option.Option<Workspace>) =>
  Effect.gen(function* () {
    if (Option.isNone(workspace) || workspace.value.visibleTab === null) return
    const paneId = workspace.value.visibleTab
    yield* Effect.logDebug('Resuming the visible tab', { paneId })
    window.dia.selectTab(paneId)
  })

const completeSentDrafts = (registry: AtomRegistry.AtomRegistry, workspace: Workspace) =>
  Effect.gen(function* () {
    const drafts = registry.get(draftsAtom)
    const sent = draftsSentTo(drafts, workspace)
    const last = sent.at(-1)
    if (last === undefined) return
    registry.set(
      draftsAtom,
      drafts.filter((draft) => !sent.includes(draft))
    )
    registry.set(lastTargetAtom, last.target)
    yield* Effect.logInfo('Completed drafts whose tab was created', { count: sent.length })
  })

const loadedWorkspaceAtom = Atom.subscriptionRef((get) =>
  Effect.gen(function* () {
    const ref = yield* SubscriptionRef.make(Option.none<Workspace>())
    yield* fromListener<Workspace>((push) =>
      window.dia.onWorkspaceChanged((event) => push(event.workspace))
    ).pipe(
      Stream.runForEach((workspace) =>
        Effect.gen(function* () {
          yield* SubscriptionRef.set(ref, Option.some(workspace))
          yield* completeSentDrafts(get.registry, workspace)
          const form = get.registry.get(newThreadFormAtom)
          if (Option.isSome(form) && closesNewThreadForm(form.value, workspace)) {
            get.registry.set(newThreadFormAtom, Option.none())
          }
          const page = get.registry.get(openPageAtom)
          if (Option.isSome(page) && closesOpenPage(page.value, workspace)) {
            yield* Effect.logDebug('The workspace showed a tab, closing the open page')
            get.registry.set(openPageAtom, Option.none())
          }
        })
      ),
      Effect.forkScoped
    )
    const fetched = yield* Effect.promise(() => window.dia.getWorkspace())
    const current = yield* SubscriptionRef.updateAndGet(ref, (existing) =>
      Option.isSome(existing) ? existing : Option.some(fetched)
    )
    yield* Effect.logInfo('Loaded the workspace', { projects: fetched.projects.length })
    yield* resumeVisibleTab(current)
    return ref
  })
).pipe(Atom.keepAlive)

/**
 * The workspace: projects in order, their tabs and the visible tab. `None` until it first loads;
 * then it follows every `WorkspaceChanged`. Read with `useAtomValue(workspaceAtom)`.
 */
export const workspaceAtom = Atom.make(
  (get): Option.Option<Workspace> =>
    AsyncResult.getOrElse(get(loadedWorkspaceAtom), () => Option.none<Workspace>())
).pipe(Atom.keepAlive)

const storedTranscriptWidthAtom = Atom.make(
  Effect.promise(() => window.dia.getTranscriptWidth()).pipe(
    Effect.tap((width) => Effect.logDebug('Loaded the transcript width', { width }))
  )
).pipe(Atom.keepAlive)

const chosenTranscriptWidthAtom = Atom.make<TranscriptWidth | null>(null).pipe(Atom.keepAlive)

/**
 * The app-wide maximum width of the transcript column. Reads `'default'` until the persisted
 * choice loads. Set it to change and persist the width.
 */
export const transcriptWidthAtom = Atom.writable(
  (get): TranscriptWidth =>
    get(chosenTranscriptWidthAtom) ??
    AsyncResult.getOrElse(get(storedTranscriptWidthAtom), () => DEFAULT_TRANSCRIPT_WIDTH),
  (ctx, width: TranscriptWidth) => {
    ctx.set(chosenTranscriptWidthAtom, width)
    window.dia.setTranscriptWidth(width)
  }
).pipe(Atom.keepAlive)

/** What the content area shows; `undefined` until the workspace loads. See {@link viewOf}. */
export const viewAtom = Atom.make((get): View | undefined =>
  viewOf(get(workspaceAtom), get(newThreadFormAtom), get(openPageAtom), FALLBACK_DRAFT_ID)
).pipe(Atom.keepAlive)
