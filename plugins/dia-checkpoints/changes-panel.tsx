import type { GitFileChange, PluginServices } from '@dia/plugin'
import {
  Button,
  callHost,
  cn,
  followHost,
  ToggleGroup,
  ToggleGroupItem
} from '@dia/renderer-plugin'
import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { ChevronRightIcon, RefreshCwIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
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
  type WorkingTreeChanges,
  type WorkingTreeView
} from './calls'

const PLUGIN = 'dia-checkpoints'

/** Makes the atoms that follow each run's changes for the `dia-checkpoints` renderer entry `ctx`. */
export const makeChangesAtoms = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.family((runId: string) => Atom.make(followHost(ctx, FollowRunChanges, { runId })))

/** The atom family {@link makeChangesAtoms} makes; {@link ChangesPanel} reads one of its atoms. */
export type ChangesAtoms = ReturnType<typeof makeChangesAtoms>

type LineKind = 'added' | 'deleted' | 'hunk' | 'context'

const kindOf = (line: string): LineKind => {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'added'
  if (line.startsWith('-')) return 'deleted'
  return 'context'
}

/** The lines of `patch` from its first hunk on, each with its kind; file headers are dropped. */
export const patchLines = (patch: string): ReadonlyArray<{ text: string; kind: LineKind }> => {
  const lines = patch.replace(/\n$/, '').split('\n')
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'))
  if (firstHunk === -1) return []
  return lines.slice(firstHunk).map((text) => ({ text, kind: kindOf(text) }))
}

/**
 * The summary a turn header shows for the files a turn changed: the file count and the added and
 * deleted line totals, for example `2 files +14 −3`. Binary files count as files with no lines.
 */
export const turnSummary = (files: ReadonlyArray<GitFileChange>): string => {
  const added = files.reduce((sum, file) => sum + file.added, 0)
  const deleted = files.reduce((sum, file) => sum + file.deleted, 0)
  const count = files.length === 1 ? '1 file' : `${files.length} files`
  return `${count} +${added} −${deleted}`
}

const lineClass: Record<LineKind, string> = {
  added: 'bg-primary/10 text-foreground',
  deleted: 'bg-muted text-muted-foreground',
  hunk: 'text-muted-foreground',
  context: 'text-foreground'
}

function Patch({
  runId,
  comparison,
  path
}: {
  readonly runId: string
  readonly comparison: Comparison
  readonly path: string
}): React.JSX.Element {
  const diffAtom = useMemo(
    () => Atom.make(callHost(PLUGIN, GetFileDiff, { runId, comparison, path })),
    [runId, comparison, path]
  )
  const result = useAtomValue(diffAtom)
  return AsyncResult.match(result, {
    onInitial: () => <p className="pl-5 text-muted-foreground text-xs">Loading the diff…</p>,
    onFailure: () => (
      <p className="pl-5 text-muted-foreground text-xs">This diff is not available.</p>
    ),
    onSuccess: ({ value }) => {
      const lines = patchLines(value)
      if (lines.length === 0) {
        return <p className="pl-5 text-muted-foreground text-xs">No text changes</p>
      }
      return (
        <pre className="overflow-x-auto rounded-md border py-1 font-mono text-[11px] leading-4">
          {lines.map((line, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: patch lines repeat and carry no id
              key={index}
              className={cn('w-max min-w-full px-2 whitespace-pre', lineClass[line.kind])}
            >
              {line.text}
            </div>
          ))}
        </pre>
      )
    }
  })
}

const fileName = (path: string) => path.split('/').at(-1) ?? path

const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')

function FileRow({
  runId,
  comparison,
  file
}: {
  readonly runId: string
  readonly comparison: Comparison
  readonly file: GitFileChange
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <li className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        title={file.path}
        onClick={() => setOpen((value) => !value)}
        className="-mx-1 flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 text-left hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')}
        />
        <span className="min-w-0 truncate font-mono text-xs">{fileName(file.path)}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground text-xs">
          {folderOf(file.path)}
        </span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {file.binary ? 'Binary' : `+${file.added} −${file.deleted}`}
        </span>
      </button>
      {open && <Patch runId={runId} comparison={comparison} path={file.path} />}
    </li>
  )
}

function TurnFiles({
  runId,
  changes
}: {
  readonly runId: string
  readonly changes: TurnChanges
}): React.JSX.Element {
  if (changes._tag === 'TurnOpen') {
    return <p className="text-muted-foreground text-xs">Changes show when this turn ends</p>
  }
  if (changes.files.length === 0) {
    return <p className="text-muted-foreground text-xs">No file changes</p>
  }
  return (
    <FileList
      runId={runId}
      comparison={TurnComparison.make({ turn: changes.turn })}
      files={changes.files}
    />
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
  return (
    <ul className="flex flex-col gap-1">
      {files.map((file) => (
        <FileRow key={file.path} runId={runId} comparison={comparison} file={file} />
      ))}
    </ul>
  )
}

function Turn({
  runId,
  changes
}: {
  readonly runId: string
  readonly changes: TurnChanges
}): React.JSX.Element {
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <h3 className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 text-muted-foreground">Turn {changes.turn}</span>
        <span className="min-w-0 flex-1 truncate font-medium" title={changes.prompt}>
          {changes.prompt}
        </span>
        {changes._tag === 'TurnFinished' && changes.files.length > 0 && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {turnSummary(changes.files)}
          </span>
        )}
      </h3>
      <TurnFiles runId={runId} changes={changes} />
    </li>
  )
}

type PanelView = 'Turns' | 'Uncommitted' | 'All'

type AllView = 'SinceSessionStart' | 'BranchVsBase'

const WORKING_TREE_VIEWS: Record<WorkingTreeView['_tag'], WorkingTreeView> = {
  Uncommitted: Uncommitted.make({}),
  SinceSessionStart: SinceSessionStart.make({}),
  BranchVsBase: BranchVsBase.make({})
}

const followView = (runId: string, view: WorkingTreeView['_tag']) =>
  Atom.make(followHost(PLUGIN, FollowWorkingTreeView, { runId, view: WORKING_TREE_VIEWS[view] }))

type ViewAtom = ReturnType<typeof followView>

function Note({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <p className="text-muted-foreground text-sm">{children}</p>
}

const NO_CHANGES = 'No changes yet'

const NOT_A_REPOSITORY = 'Not a git repository'

const missingText: Record<Exclude<WorkingTreeChanges['_tag'], 'ViewFiles'>, string> = {
  NoTurns: NO_CHANGES,
  NoBaseBranch: 'No base branch',
  NoCommits: 'No commits yet',
  NotARepository: NOT_A_REPOSITORY,
  ViewUnavailable: 'These changes are not available'
}

function WorkingTreeFiles({
  runId,
  viewAtom
}: {
  readonly runId: string
  readonly viewAtom: ViewAtom
}): React.JSX.Element {
  const result = useAtomValue(viewAtom)
  const changes = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (changes === undefined) {
    return (
      <Note>
        {AsyncResult.isFailure(result) ? missingText.ViewUnavailable : 'Reading the working tree…'}
      </Note>
    )
  }
  if (changes._tag !== 'ViewFiles') return <Note>{missingText[changes._tag]}</Note>
  if (changes.files.length === 0) return <Note>{NO_CHANGES}</Note>
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-muted-foreground text-xs tabular-nums">{turnSummary(changes.files)}</h3>
      <FileList
        key={changes.reading}
        runId={runId}
        comparison={ViewComparison.make({ reading: changes.reading })}
        files={changes.files}
      />
    </section>
  )
}

function RefreshButton({ viewAtom }: { readonly viewAtom: ViewAtom }): React.JSX.Element {
  const refresh = useAtomRefresh(viewAtom)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Refresh"
      title="Read the working tree again"
      className="ml-auto"
      onClick={refresh}
    >
      <RefreshCwIcon />
    </Button>
  )
}

function TurnList({
  runId,
  changesAtoms
}: {
  readonly runId: string
  readonly changesAtoms: ChangesAtoms
}): React.JSX.Element {
  const result = useAtomValue(changesAtoms(runId))
  const changes = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (changes?._tag === 'NotARepository') return <Note>{NOT_A_REPOSITORY}</Note>
  const turns = changes?._tag === 'RunTurns' ? changes.turns : []
  if (turns.length === 0) return <Note>{NO_CHANGES}</Note>
  return (
    <ul className="flex flex-col divide-y divide-border">
      {[...turns].reverse().map((turn) => (
        <Turn key={turn.turn} runId={runId} changes={turn} />
      ))}
    </ul>
  )
}

function Choice<V extends string>({
  label,
  value,
  options,
  onChange
}: {
  readonly label: string
  readonly value: V
  readonly options: Readonly<Record<V, string>>
  readonly onChange: (value: V) => void
}): React.JSX.Element {
  return (
    <ToggleGroup
      value={[value]}
      onValueChange={([next]) => {
        if (next !== undefined) onChange(next as V)
      }}
      variant="outline"
      size="sm"
      aria-label={label}
    >
      {Object.entries<string>(options).map(([option, text]) => (
        <ToggleGroupItem key={option} value={option}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

const PANEL_VIEWS: Record<PanelView, string> = {
  Turns: 'Turns',
  Uncommitted: 'Uncommitted',
  All: 'All'
}

const ALL_VIEWS: Record<AllView, string> = {
  SinceSessionStart: 'Since session start',
  BranchVsBase: 'Branch vs base'
}

/**
 * The right panel's Changes body for run `runId`. A switcher chooses `Turns` (the run's turns,
 * newest first, each with the files it changed; it follows `changesAtoms(runId)`), `Uncommitted`
 * (the working tree against `HEAD`) or `All` (the working tree since the run's first turn, or
 * against the branch's merge-base with its base branch). Every view lists files that open to
 * their patch; the working-tree views have a Refresh button that reads the working tree again.
 */
export function ChangesPanel({
  runId,
  changesAtoms
}: {
  readonly runId: string
  readonly changesAtoms: ChangesAtoms
}): React.JSX.Element {
  const [panelView, setPanelView] = useState<PanelView>('Turns')
  const [allView, setAllView] = useState<AllView>('SinceSessionStart')
  const viewAtom = useMemo(
    () => followView(runId, panelView === 'Uncommitted' ? 'Uncommitted' : allView),
    [runId, panelView, allView]
  )
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Choice
          label="Show changes"
          value={panelView}
          options={PANEL_VIEWS}
          onChange={setPanelView}
        />
        {panelView !== 'Turns' && <RefreshButton viewAtom={viewAtom} />}
      </div>
      {panelView === 'All' && (
        <Choice label="Compare against" value={allView} options={ALL_VIEWS} onChange={setAllView} />
      )}
      {panelView === 'Turns' ? (
        <TurnList runId={runId} changesAtoms={changesAtoms} />
      ) : (
        <WorkingTreeFiles runId={runId} viewAtom={viewAtom} />
      )}
    </div>
  )
}
