import type { PaneId } from '@dia/plugin'
import {
  Button,
  callHost,
  followHost,
  formatElapsed,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  Marker,
  MarkerContent,
  MarkerIcon,
  StepStatusIcon,
  tabOf,
  toast,
  useWorkspace
} from '@dia/renderer-plugin'
import { useAtomValue } from '@effect/atom-react'
import { Effect, Option, Result } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { PlayIcon, SquareIcon, TerminalSquareIcon } from 'lucide-react'
import { useState } from 'react'
import {
  FollowScriptBatch,
  RetrySetup,
  RunScriptInTerminal,
  type ScriptBatchView,
  type ScriptId,
  type ScriptRun,
  type ScriptRunState,
  SendAnyway,
  StopScript,
  THREAD_SCRIPTS_PLUGIN
} from './calls'

const batchAtom = Atom.family((batchId: string) =>
  Atom.make(followHost(THREAD_SCRIPTS_PLUGIN, FollowScriptBatch, { batchId }))
)

const SHOWN_DURATION_MS = 1000

type StepState = Parameters<typeof StepStatusIcon>[0]['status']

const stepState: Record<ScriptRunState['_tag'], StepState> = {
  ScriptWaiting: 'pending',
  ScriptRunning: 'running',
  ScriptSucceeded: 'done',
  ScriptFailed: 'failed',
  ScriptTimedOut: 'failed',
  ScriptSkipped: 'pending',
  ScriptStopped: 'failed'
}

const stateText = (state: ScriptRunState): string | undefined => {
  switch (state._tag) {
    case 'ScriptFailed':
      return state.exitCode === -1 ? 'could not start' : `exit ${state.exitCode}`
    case 'ScriptTimedOut':
      return 'timed out'
    case 'ScriptSkipped':
      return 'skipped'
    case 'ScriptStopped':
      return 'stopped'
    default:
      return undefined
  }
}

const spokenState: Record<ScriptRunState['_tag'], string> = {
  ScriptWaiting: 'waiting',
  ScriptRunning: 'running',
  ScriptSucceeded: 'finished',
  ScriptFailed: 'failed',
  ScriptTimedOut: 'timed out',
  ScriptSkipped: 'skipped',
  ScriptStopped: 'stopped'
}

const showsOutput = (state: ScriptRunState) =>
  state._tag === 'ScriptRunning' || state._tag === 'ScriptFailed' || state._tag === 'ScriptTimedOut'

const report = (action: string) =>
  Effect.catch((error: { readonly _tag: string; readonly message?: string }) =>
    Effect.sync(() => {
      toast.add({
        title: action,
        description: error.message ?? error._tag,
        type: 'error'
      })
    }).pipe(Effect.andThen(Effect.logWarning(action, { reason: error._tag })))
  )

const stopScript = (batchId: string, scriptId: ScriptId) =>
  Effect.runFork(
    callHost(THREAD_SCRIPTS_PLUGIN, StopScript, { batchId, scriptId }).pipe(
      report('Could not stop the script')
    )
  )

const runInTerminal = (runId: string, scriptId: ScriptId) =>
  Effect.runFork(
    callHost(THREAD_SCRIPTS_PLUGIN, RunScriptInTerminal, { runId, scriptId }).pipe(
      report('Could not open a terminal for the script')
    )
  )

const retry = (batchId: string) =>
  Effect.runFork(
    callHost(THREAD_SCRIPTS_PLUGIN, RetrySetup, { batchId }).pipe(
      report('Could not retry the setup scripts')
    )
  )

const sendAnyway = (batchId: string) =>
  Effect.runFork(
    callHost(THREAD_SCRIPTS_PLUGIN, SendAnyway, { batchId }).pipe(
      report('Could not send the queued messages')
    )
  )

function ScriptRow({
  run,
  output,
  batchId,
  runId,
  open: threadOpen
}: {
  readonly run: ScriptRun
  readonly output: string
  readonly batchId: string
  readonly runId: string
  readonly open: boolean
}) {
  const [toggled, setToggled] = useState<{ readonly state: string; readonly open: boolean }>()
  const expanded = toggled?.state === run.state._tag ? toggled.open : showsOutput(run.state)
  const text = stateText(run.state)
  const running = run.state._tag === 'ScriptRunning'
  return (
    <li className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <Marker className="min-w-0 flex-1 pl-0.5 text-xs">
          <MarkerIcon className="flex items-center justify-center">
            <StepStatusIcon status={stepState[run.state._tag]} />
          </MarkerIcon>
          <MarkerContent className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 text-foreground/90">{run.name}</span>
            <span className="truncate font-mono" title={run.command}>
              {run.command}
            </span>
            {text === undefined ? null : <span className="shrink-0 text-foreground">{text}</span>}
            {run.durationMs !== undefined && run.durationMs >= SHOWN_DURATION_MS ? (
              <span className="ml-auto shrink-0 tabular-nums">{formatElapsed(run.durationMs)}</span>
            ) : null}
          </MarkerContent>
          <span className="sr-only">{spokenState[run.state._tag]}</span>
        </Marker>
        {threadOpen && running ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label={`Stop ${run.name}`}
            onClick={() => stopScript(batchId, run.scriptId)}
          >
            <SquareIcon data-icon="inline-start" />
            Stop
          </Button>
        ) : null}
        {threadOpen && !running ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Run ${run.name} in a terminal`}
            title="Run in a terminal"
            onClick={() => runInTerminal(runId, run.scriptId)}
          >
            <PlayIcon />
          </Button>
        ) : null}
      </div>
      {output === '' ? null : (
        <details
          className="group pl-6"
          open={expanded}
          onToggle={(event) =>
            setToggled({ state: run.state._tag, open: event.currentTarget.open })
          }
        >
          <summary className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
            {expanded ? 'Hide output' : 'Show output'}
          </summary>
          <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-xs whitespace-pre-wrap break-all text-foreground/90">
            {output}
          </pre>
        </details>
      )}
    </li>
  )
}

const failedName = (view: ScriptBatchView): string | undefined =>
  view.batch.scripts.find(
    (run) => run.state._tag === 'ScriptFailed' || run.state._tag === 'ScriptStopped'
  )?.name

const holdText = (view: ScriptBatchView): string | undefined => {
  if (!view.holding) return undefined
  const failed = failedName(view)
  return failed === undefined
    ? 'Queued messages send when setup finishes.'
    : `${failed} failed. Queued messages wait until you retry or send them.`
}

function Batch({ view, paneId }: { readonly view: ScriptBatchView; readonly paneId: PaneId }) {
  const workspace = useWorkspace()
  const threadOpen = workspace !== undefined && Result.isSuccess(tabOf(workspace, paneId))
  const { batch } = view
  const note = holdText(view)
  return (
    <Item variant="outline" size="sm" className="flex-col flex-nowrap items-stretch gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <ItemMedia variant="icon">
          <TerminalSquareIcon />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle>{batch.phase === 'Setup' ? 'Setup scripts' : 'Teardown scripts'}</ItemTitle>
          {note === undefined ? null : <ItemDescription>{note}</ItemDescription>}
        </ItemContent>
        {threadOpen && (view.canRetry || view.holding) ? (
          <ItemActions>
            {view.canRetry ? (
              <Button size="xs" variant="outline" onClick={() => retry(batch.batchId)}>
                Retry
              </Button>
            ) : null}
            {view.holding ? (
              <Button size="xs" variant="ghost" onClick={() => sendAnyway(batch.batchId)}>
                Send anyway
              </Button>
            ) : null}
          </ItemActions>
        ) : null}
      </div>
      <ol
        aria-label={batch.phase === 'Setup' ? 'Setup scripts' : 'Teardown scripts'}
        className="flex min-w-0 flex-col gap-1.5"
      >
        {batch.scripts.map((run) => (
          <ScriptRow
            key={run.scriptId}
            run={run}
            output={view.output[run.scriptId] ?? ''}
            batchId={batch.batchId}
            runId={batch.runId}
            open={threadOpen}
          />
        ))}
      </ol>
    </Item>
  )
}

/**
 * The transcript item of one script batch: its scripts with their state, duration and output,
 * and the batch's Stop, Run, Retry and Send anyway controls while its thread is open. Draws
 * nothing until the batch loads, and for a batch the plugin no longer has.
 */
export function ScriptBatchItem({
  paneId,
  itemId
}: {
  readonly paneId: PaneId
  readonly itemId: string
}) {
  const result = useAtomValue(batchAtom(itemId))
  const view = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  if (view === undefined) return null
  return <Batch view={view} paneId={paneId} />
}
