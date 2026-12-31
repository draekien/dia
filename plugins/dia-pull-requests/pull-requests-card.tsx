import { FactLine, useProvided } from '@dia/renderer-plugin'
import { type RightPanelControl, RightPanelKey } from '@dia-plugin/dia-chat/slots'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import type { MouseEvent } from 'react'
import type { PullRequestAtoms } from './atoms'
import type { LinkedPullRequest } from './calls'
import { cardLines, factLine } from './summary'

const isMac =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)

const OPEN_IN_BROWSER_HINT = `${isMac ? '⌘' : 'Ctrl'}+click to open in the browser`

const opensPanel = (event: MouseEvent): boolean =>
  event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey

/** The run's linked pull requests from `atoms`, or an empty list until the first answer. */
export const useRunPullRequests = (
  atoms: PullRequestAtoms,
  runId: string
): ReadonlyArray<LinkedPullRequest> => {
  const result = useAtomValue(atoms.runPullRequests(runId))
  return AsyncResult.isSuccess(result) ? (Option.getOrUndefined(result.value) ?? []) : []
}

function Fact({
  pullRequest,
  onOpen
}: {
  readonly pullRequest: LinkedPullRequest
  readonly onOpen: (() => void) | undefined
}): React.JSX.Element {
  const { label, title, detail } = factLine(pullRequest)
  const { name } = cardLines(pullRequest)
  return (
    <FactLine label={label} title={onOpen === undefined ? undefined : OPEN_IN_BROWSER_HINT}>
      <a
        href={pullRequest.url}
        target="_blank"
        rel="noreferrer"
        aria-label={
          onOpen === undefined
            ? `Open ${name} in the browser`
            : `Show ${name} in the Pull request panel`
        }
        onClick={(event) => {
          if (onOpen === undefined || !opensPanel(event)) return
          event.preventDefault()
          onOpen()
        }}
        className="-mx-1 flex min-w-0 flex-1 items-baseline gap-2 rounded-sm px-1 hover:bg-foreground/4 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {title !== '' && <span className="min-w-0 truncate">{title}</span>}
        <span
          className={
            title === ''
              ? 'min-w-0 truncate text-muted-foreground'
              : 'shrink-0 text-muted-foreground text-xs'
          }
        >
          {detail}
        </span>
      </a>
    </FactLine>
  )
}

/**
 * The session rail's Pull requests row for the tab showing run `runId`: one line per linked pull
 * request, labelled with its number; renders nothing while none is linked. Clicking a row shows it in the `Pull request`
 * right panel, the list entry `panel` names; Ctrl+click (⌘+click on macOS) or a middle click
 * opens it in the browser instead, as every click does while no plugin provides `RightPanelKey`.
 */
export function PullRequestsRow({
  runId,
  atoms,
  panel
}: {
  readonly runId: string
  readonly atoms: PullRequestAtoms
  readonly panel: { readonly plugin: string; readonly id: string }
}): React.JSX.Element | null {
  const pullRequests = useRunPullRequests(atoms, runId)
  const setShown = useAtomSet(atoms.shown(runId))
  const rightPanel = useProvided(RightPanelKey)
  if (pullRequests.length === 0) return null
  const showIn = (control: RightPanelControl, url: LinkedPullRequest['url']) => {
    setShown(url)
    control.open(runId, panel)
    Effect.runSync(Effect.logDebug('Opened a pull request in the panel', { runId, url }))
  }
  return (
    <>
      {pullRequests.map((pullRequest) => (
        <Fact
          key={pullRequest.url}
          pullRequest={pullRequest}
          onOpen={rightPanel === undefined ? undefined : () => showIn(rightPanel, pullRequest.url)}
        />
      ))}
    </>
  )
}
