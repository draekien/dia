import type { PluginServices } from '@dia/plugin'
import {
  Button,
  callHost,
  cn,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  followHost,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useDelayElapsed
} from '@dia/renderer-plugin'
import type { GitFileChange } from '@dia-plugin/dia-git/git'
import { useAtom, useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Duration, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { ChevronRightIcon, RefreshCwIcon } from 'lucide-react'
import { type CSSProperties, useId, useMemo, useState } from 'react'
import {
  BranchVsBase,
  type Comparison,
  FollowRunChanges,
  FollowWorkingTreeView,
  GetFileDiff,
  SinceSessionStart,
  type TurnChanges,
  TurnComparison,
  Uncommitted,
  ViewComparison,
  type ViewFiles,
  type WorkingTreeView
} from './calls'

const PLUGIN = 'dia-checkpoints'

/** Makes the atoms that follow each run's changes for the `dia-checkpoints` renderer entry `ctx`. */
export const makeChangesAtoms = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.family((runId: string) => Atom.make(followHost(ctx, FollowRunChanges, { runId })))

/** The atom family {@link makeChangesAtoms} makes; {@link ChangesPanel} reads one of its atoms. */
export type ChangesAtoms = ReturnType<typeof makeChangesAtoms>

type LineKind = 'added' | 'deleted' | 'hunk' | 'context' | 'note'

const kindOf = (line: string): LineKind => {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'added'
  if (line.startsWith('-')) return 'deleted'
  if (line.startsWith('\\')) return 'note'
  return 'context'
}

const HUNK_START = /^@@ -\d+(?:,\d+)? \+(\d+)/

/** One line of a patch; see {@link patchLines}. */
export interface PatchLine {
  readonly text: string
  readonly kind: LineKind
  readonly number?: number
}

/**
 * The lines of `patch` from its first hunk on, each with its kind; file headers are dropped. An
 * added or context line carries its `number` in the new version of the file; a deleted line, a
 * hunk header and a `\ No newline at end of file` note carry none.
 */
export const patchLines = (patch: string): ReadonlyArray<PatchLine> => {
  const lines = patch.replace(/\n$/, '').split('\n')
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'))
  if (firstHunk === -1) return []
  let next = 0
  return lines.slice(firstHunk).map((text): PatchLine => {
    const kind = kindOf(text)
    if (kind === 'hunk') next = Number(HUNK_START.exec(text)?.[1] ?? 0)
    if (kind !== 'added' && kind !== 'context') return { text, kind }
    next += 1
    return { text, kind, number: next - 1 }
  })
}

/** `1 file` or `n files`, for a count of changed files. */
export const fileCount = (count: number): string => (count === 1 ? '1 file' : `${count} files`)

/** The added and deleted line totals of `files`; a binary file adds no lines. */
export const lineTotals = (
  files: ReadonlyArray<GitFileChange>
): { readonly added: number; readonly deleted: number } => ({
  added: files.reduce((sum, file) => sum + file.added, 0),
  deleted: files.reduce((sum, file) => sum + file.deleted, 0)
})

function LineCounts({
  added,
  deleted
}: {
  readonly added: number
  readonly deleted: number
}): React.JSX.Element | null {
  if (added === 0 && deleted === 0) return null
  return (
    <span className="flex shrink-0 gap-1.5 text-xs tabular-nums">
      <span aria-hidden="true" className="contents">
        {added > 0 && <span className="text-(--syntax-addition)">+{added}</span>}
        {deleted > 0 && <span className="text-(--syntax-deletion)">−{deleted}</span>}
      </span>
      <span className="sr-only">
        {added} lines added, {deleted} removed
      </span>
    </span>
  )
}

const LOADING_DELAY = Duration.millis(150)

function Loading({ children }: { readonly children: React.ReactNode }): React.JSX.Element | null {
  return useDelayElapsed(LOADING_DELAY) ? (
    <p role="status" className="text-muted-foreground text-xs">
      {children}
    </p>
  ) : null
}

function State({
  title,
  children,
  action
}: {
  readonly title: string
  readonly children: React.ReactNode
  readonly action?: React.ReactNode
}): React.JSX.Element {
  return (
    <Empty role="status" className="gap-3 px-2 py-8">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {action !== undefined && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  )
}

function CouldNotRead({ onRetry }: { readonly onRetry: () => void }): React.JSX.Element {
  return (
    <State
      title="Could not read the changes"
      action={
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      dia could not read this run's changes.
    </State>
  )
}

function NotARepository(): React.JSX.Element {
  return (
    <State title="Not a git repository">
      This run's folder is not in a git repository, so it has no changes to show.
    </State>
  )
}

const markOf: Partial<Record<LineKind, 'added' | 'removed'>> = {
  added: 'added',
  deleted: 'removed'
}

/**
 * The `GetFileDiff` payload for the patch of `path` in `comparison` of run `runId`. Pass
 * `previousPath` for a renamed file; the payload has no `previousPath` key otherwise.
 */
export const diffPayload = (
  runId: string,
  comparison: Comparison,
  path: string,
  previousPath?: string
) => ({ runId, comparison, path, ...(previousPath === undefined ? {} : { previousPath }) })

function Patch({
  runId,
  comparison,
  path,
  previousPath
}: {
  readonly runId: string
  readonly comparison: Comparison
  readonly path: string
  readonly previousPath: string | undefined
}): React.JSX.Element {
  const diffAtom = useMemo(
    () =>
      Atom.make(callHost(PLUGIN, GetFileDiff, diffPayload(runId, comparison, path, previousPath))),
    [runId, comparison, path, previousPath]
  )
  const result = useAtomValue(diffAtom)
  const patch = AsyncResult.isSuccess(result) ? result.value : undefined
  const { lines, digits } = useMemo(() => {
    const lines = patch === undefined ? [] : patchLines(patch)
    const widest = lines.reduce((max, line) => Math.max(max, line.number ?? 0), 0)
    return { lines, digits: String(widest).length }
  }, [patch])
  if (AsyncResult.isInitial(result)) {
    return <Loading>Reading the diff…</Loading>
  }
  if (AsyncResult.isFailure(result)) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        Could not read the diff of this file.
      </p>
    )
  }
  if (lines.length === 0) {
    return <p className="text-muted-foreground text-xs">No text changes</p>
  }
  return (
    <pre
      className="dia-code m-0 overflow-x-auto rounded-md border py-1 font-mono text-xs"
      data-nowrap=""
      style={{ '--line-digits': digits } as CSSProperties}
    >
      {lines.map((line, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: patch lines repeat and carry no id
          key={index}
          data-line={line.number ?? ''}
          data-mark={markOf[line.kind]}
          className={cn((line.kind === 'hunk' || line.kind === 'note') && 'text-muted-foreground')}
        >
          {line.text}
        </span>
      ))}
    </pre>
  )
}

const fileName = (path: string) => path.split('/').at(-1) ?? path

const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')

const statusWord: Record<Exclude<GitFileChange['status'], 'renamed'>, string | undefined> = {
  added: 'new',
  deleted: 'deleted',
  modified: undefined
}

/** What a changed file's collapsed row reads; see {@link rowLabel}. */
export interface RowLabel {
  readonly previousName?: string
  readonly name: string
  readonly folder: string
  readonly tag?: string
}

/**
 * The text of `file`'s collapsed row: its name, its folder and a `tag` of `new`, `deleted`,
 * `renamed` or `moved`, none for a modified file. A renamed file whose name changed also has
 * `previousName`; one that only changed folder is `moved` and has its name once.
 */
export const rowLabel = (file: GitFileChange): RowLabel => {
  const name = fileName(file.path)
  const folder = folderOf(file.path)
  if (file.status !== 'renamed') return { name, folder, tag: statusWord[file.status] }
  const previousName = fileName(file.previousPath)
  return previousName === name
    ? { name, folder, tag: 'moved' }
    : { previousName, name, folder, tag: 'renamed' }
}

function FileRow({
  runId,
  comparison,
  file,
  open,
  onToggle
}: {
  readonly runId: string
  readonly comparison: Comparison
  readonly file: GitFileChange
  readonly open: boolean
  readonly onToggle: () => void
}): React.JSX.Element {
  const patchId = useId()
  const { previousName, name, folder, tag } = rowLabel(file)
  const previousPath = file.status === 'renamed' ? file.previousPath : undefined
  return (
    <li className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? patchId : undefined}
        title={previousPath === undefined ? file.path : `${previousPath} → ${file.path}`}
        onClick={onToggle}
        className="-mx-1.5 flex min-h-7 min-w-0 items-center gap-1.5 rounded-floor px-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')}
        />
        <span className="flex min-w-0 max-w-[70%] gap-1 font-medium font-mono text-xs">
          {previousName !== undefined && (
            <>
              <span className="min-w-0 truncate">{previousName}</span>
              <span className="shrink-0">→</span>
            </>
          )}
          <span className="min-w-0 truncate">{name}</span>
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground text-xs">
          {folder}
        </span>
        {tag !== undefined && <span className="shrink-0 text-muted-foreground text-xs">{tag}</span>}
        {file.binary ? (
          <span className="shrink-0 text-muted-foreground text-xs">binary</span>
        ) : (
          <LineCounts added={file.added} deleted={file.deleted} />
        )}
      </button>
      {open && (
        <div id={patchId} className="flex flex-col gap-1 pb-2">
          {previousPath !== undefined && (
            <p className="break-all font-mono text-xs">
              <span className="block text-muted-foreground">{previousPath} →</span>
              <span className="block">{file.path}</span>
            </p>
          )}
          <Patch
            runId={runId}
            comparison={comparison}
            path={file.path}
            previousPath={previousPath}
          />
        </div>
      )}
    </li>
  )
}

function FileList({
  runId,
  comparison,
  files
}: {
  readonly runId: string
  readonly comparison: Comparison
  readonly files: ReadonlyArray<GitFileChange>
}): React.JSX.Element {
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(new Set())
  const toggle = (path: string) =>
    setOpenPaths((current) => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })
  return (
    <ul className="flex flex-col">
      {files.map((file) => (
        <FileRow
          key={file.path}
          runId={runId}
          comparison={comparison}
          file={file}
          open={openPaths.has(file.path)}
          onToggle={() => toggle(file.path)}
        />
      ))}
    </ul>
  )
}

function TurnFiles({
  runId,
  changes
}: {
  readonly runId: string
  readonly changes: TurnChanges
}): React.JSX.Element {
  const comparison = useMemo(() => TurnComparison.make({ turn: changes.turn }), [changes.turn])
  if (changes._tag === 'TurnOpen') {
    return <p className="text-muted-foreground text-xs">Changes show when this turn ends</p>
  }
  if (changes.files.length === 0) {
    return <p className="text-muted-foreground text-xs">No file changes</p>
  }
  return <FileList runId={runId} comparison={comparison} files={changes.files} />
}

function Turn({
  runId,
  changes
}: {
  readonly runId: string
  readonly changes: TurnChanges
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 text-muted-foreground">Turn {changes.turn}</span>
        <span className="min-w-0 flex-1 truncate font-medium" title={changes.prompt}>
          {changes.prompt}
        </span>
        {changes._tag === 'TurnFinished' && changes.files.length > 0 && (
          <>
            <span className="shrink-0 text-muted-foreground">
              {fileCount(changes.files.length)}
            </span>
            <LineCounts {...lineTotals(changes.files)} />
          </>
        )}
      </h3>
      <TurnFiles runId={runId} changes={changes} />
    </section>
  )
}

function TurnList({
  runId,
  changesAtoms
}: {
  readonly runId: string
  readonly changesAtoms: ChangesAtoms
}): React.JSX.Element {
  const atom = changesAtoms(runId)
  const result = useAtomValue(atom)
  const retry = useAtomRefresh(atom)
  if (AsyncResult.isFailure(result)) return <CouldNotRead onRetry={retry} />
  const changes = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (changes === undefined) return <Loading>Reading turns…</Loading>
  if (changes._tag === 'NotARepository') return <NotARepository />
  if (changes.turns.length === 0) {
    return <State title="No changes yet">Each turn's changes show here when the turn ends.</State>
  }
  return (
    <div className="flex flex-col gap-6">
      {[...changes.turns].reverse().map((turn) => (
        <Turn key={turn.turn} runId={runId} changes={turn} />
      ))}
    </div>
  )
}

type View = 'SinceSessionStart' | 'Uncommitted' | 'BranchVsBase' | 'Turns'

const VIEW_LABELS: Record<View, string> = {
  SinceSessionStart: 'Since session start',
  Uncommitted: 'Uncommitted',
  BranchVsBase: 'Branch vs base',
  Turns: 'Each turn'
}

const chosenViews = Atom.family((_runId: string) =>
  Atom.make<View>('SinceSessionStart').pipe(Atom.keepAlive)
)

const WORKING_TREE_VIEWS: Record<WorkingTreeView['_tag'], WorkingTreeView> = {
  Uncommitted: Uncommitted.make({}),
  SinceSessionStart: SinceSessionStart.make({}),
  BranchVsBase: BranchVsBase.make({})
}

const followView = (runId: string, view: WorkingTreeView['_tag']) =>
  Atom.make(followHost(PLUGIN, FollowWorkingTreeView, { runId, view: WORKING_TREE_VIEWS[view] }))

type ViewAtom = ReturnType<typeof followView>

const changedSince = (view: WorkingTreeView['_tag'], files: ViewFiles): string => {
  switch (view) {
    case 'Uncommitted':
      return 'changed since the last commit'
    case 'SinceSessionStart':
      return 'changed since the session started'
    case 'BranchVsBase':
      return `changed since branching from ${files.baseBranch ?? 'the base branch'}`
  }
}

function NoFiles({
  view,
  files
}: {
  readonly view: WorkingTreeView['_tag']
  readonly files: ViewFiles
}): React.JSX.Element {
  switch (view) {
    case 'Uncommitted':
      return <State title="No uncommitted changes">The working tree matches the last commit.</State>
    case 'SinceSessionStart':
      return (
        <State title="No changes since the session started">
          The working tree matches how it was when the first turn started.
        </State>
      )
    case 'BranchVsBase':
      return (
        <State title={`No changes against ${files.baseBranch ?? 'the base branch'}`}>
          This branch has no commits or edits since it left its base branch.
        </State>
      )
  }
}

function WorkingTreeFiles({
  runId,
  view,
  viewAtom,
  onChoose
}: {
  readonly runId: string
  readonly view: WorkingTreeView['_tag']
  readonly viewAtom: ViewAtom
  readonly onChoose: (view: View) => void
}): React.JSX.Element {
  const result = useAtomValue(viewAtom)
  const retry = useAtomRefresh(viewAtom)
  const changes = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (AsyncResult.isFailure(result) || changes?._tag === 'ViewUnavailable') {
    return <CouldNotRead onRetry={retry} />
  }
  if (changes === undefined) return <Loading>Reading the working tree…</Loading>
  switch (changes._tag) {
    case 'NotARepository':
      return <NotARepository />
    case 'NoTurns':
      return (
        <State title="No changes yet">
          This view lists what changed after the run's first turn started.
        </State>
      )
    case 'NoCommits':
      return (
        <State
          title="No commits yet"
          action={
            <Button variant="outline" onClick={() => onChoose('SinceSessionStart')}>
              Show since session start
            </Button>
          }
        >
          This repository has no commit to compare the working tree against.
        </State>
      )
    case 'NoBaseBranch':
      return (
        <State title="No base branch">
          dia looked for origin/HEAD, main and master, and found none that shares history with this
          branch.
        </State>
      )
    case 'ViewFiles':
      if (changes.files.length === 0) return <NoFiles view={view} files={changes} />
      return (
        <section className="flex flex-col gap-2">
          <h3 className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground text-xs">
            <span>
              <span className="font-medium text-foreground">{fileCount(changes.files.length)}</span>{' '}
              {changedSince(view, changes)}
            </span>
            <LineCounts {...lineTotals(changes.files)} />
          </h3>
          <FileList
            runId={runId}
            comparison={ViewComparison.make({ reading: changes.reading })}
            files={changes.files}
          />
        </section>
      )
  }
}

function RefreshButton({ viewAtom }: { readonly viewAtom: ViewAtom }): React.JSX.Element {
  const refresh = useAtomRefresh(viewAtom)
  const result = useAtomValue(viewAtom)
  const value = AsyncResult.isSuccess(result) ? result.value : undefined
  const [refreshedFrom, setRefreshedFrom] = useState<{ readonly value: typeof value }>()
  const reading =
    AsyncResult.isInitial(result) ||
    (refreshedFrom !== undefined && refreshedFrom.value === value && !AsyncResult.isFailure(result))
  const readAgain = () => {
    setRefreshedFrom({ value })
    refresh()
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh"
            className="ml-auto"
            onClick={readAgain}
          >
            {reading ? <Spinner /> : <RefreshCwIcon />}
          </Button>
        }
      />
      <TooltipContent>Read the working tree again</TooltipContent>
    </Tooltip>
  )
}

function ViewSelect({
  view,
  onChoose
}: {
  readonly view: View
  readonly onChoose: (view: View) => void
}): React.JSX.Element {
  return (
    <Select
      value={view}
      onValueChange={(next) => {
        if (next !== null) onChoose(next)
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label="Compare"
        className="-ml-2 h-7 min-w-0 max-w-full border-transparent px-2 font-medium text-xs shadow-none dark:bg-transparent"
      >
        <SelectValue>{VIEW_LABELS[view]}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectGroup>
          {Object.entries<string>(VIEW_LABELS).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * The right panel's Changes body for run `runId`. A `Compare` menu in its header chooses what the
 * panel lists: `Since session start` (the default: the working tree against the start of the run's
 * first turn since its last conversation reset), `Uncommitted` (against `HEAD`), `Branch vs base` (against the branch's merge-base with
 * its base branch) or `Each turn` (the run's turns, newest first, following `changesAtoms(runId)`).
 * The choice is kept per run while dia runs. Every view lists files that open to their patch; the
 * working-tree views have a Refresh button that reads the working tree again.
 */
export function ChangesPanel({
  runId,
  changesAtoms
}: {
  readonly runId: string
  readonly changesAtoms: ChangesAtoms
}): React.JSX.Element {
  const [view, setView] = useAtom(chosenViews(runId))
  const workingTreeView = view === 'Turns' ? undefined : view
  const viewAtom = useMemo(
    () => (workingTreeView === undefined ? undefined : followView(runId, workingTreeView)),
    [runId, workingTreeView]
  )
  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-11 items-center gap-2 border-b px-3">
        <ViewSelect view={view} onChoose={setView} />
        {viewAtom !== undefined && <RefreshButton viewAtom={viewAtom} />}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {workingTreeView === undefined || viewAtom === undefined ? (
          <TurnList runId={runId} changesAtoms={changesAtoms} />
        ) : (
          <WorkingTreeFiles
            key={`${runId}/${workingTreeView}`}
            runId={runId}
            view={workingTreeView}
            viewAtom={viewAtom}
            onChoose={setView}
          />
        )}
      </div>
    </div>
  )
}
