import {
  Button,
  cn,
  formatResetTime,
  useNow,
  useProvided,
  useServiceAtom
} from '@dia/renderer-plugin'
import { NO_SUMMARIES, RunSummariesUiKey } from '@dia-plugin/dia-run-events/ui'
import { WorkspaceUiKey, workspaceActionsOrAbsent } from '@dia-plugin/dia-workspace/ui'
import { Duration } from 'effect'
import { useRef } from 'react'
import { accountBannerOf, type AccountBanner as Banner } from './account-banner-state'

const agents = (count: number): string => (count === 1 ? '1 agent' : `${count} agents`)

function ResetTime({ at }: { at: number }) {
  const nowMs = useNow(Duration.minutes(1))
  return <>{formatResetTime(at, nowMs)}</>
}

function BannerContent({
  banner,
  onResume
}: {
  banner: Banner
  onResume: (paneIds: ReadonlyArray<string>) => void
}) {
  switch (banner._tag) {
    case 'SignedOutBanner':
      return (
        <>
          <span>
            Claude Code is not signed in. Run <code className="font-mono">claude auth login</code>,
            then
          </span>
          <Button variant="ghost" size="sm" onClick={() => onResume(banner.paneIds)}>
            Retry
          </Button>
        </>
      )
    case 'LimitResetBanner':
    case 'LimitUnknownBanner': {
      const lead =
        banner._tag === 'LimitResetBanner'
          ? 'Usage limit has reset'
          : 'Usage limit reached, reset time unknown'
      return (
        <>
          <span>{`${lead}, ${agents(banner.paneIds.length)} waiting`}</span>
          <Button variant="ghost" size="sm" onClick={() => onResume(banner.paneIds)}>
            Resume all
          </Button>
        </>
      )
    }
    case 'LimitWaitingBanner':
      return (
        <span>
          Usage limit reached. You can resume {agents(banner.count)} at{' '}
          <ResetTime at={banner.resetsAt} />
        </span>
      )
    case 'LimitResumingBanner':
      return (
        <span>
          Usage limit reached. dia resumes {agents(banner.count)} at{' '}
          <ResetTime at={banner.resumesAt} />
        </span>
      )
  }
}

/**
 * The app-wide strip that tells the user an agent is parked because the account refused its turn:
 * Claude Code is not signed in, or a usage limit was reached. It offers Retry or Resume all when
 * only the user can resume the agents, and is empty while no agent is parked. Place it above the
 * content area.
 */
export function AccountBanner(): React.JSX.Element {
  const actions = workspaceActionsOrAbsent(useProvided(WorkspaceUiKey))
  const summaries = useServiceAtom(RunSummariesUiKey, (ui) => ui.summaries, NO_SUMMARIES)
  const regionRef = useRef<HTMLDivElement>(null)
  const banner = accountBannerOf(summaries.values())
  const resume = (paneIds: ReadonlyArray<string>) => {
    regionRef.current?.focus()
    for (const paneId of paneIds) actions.resumeParkedAgent(paneId)
  }
  return (
    <div
      ref={regionRef}
      role="status"
      tabIndex={-1}
      className={cn(
        'outline-none',
        banner !== null &&
          'flex min-h-9 shrink-0 items-center gap-2 border-b px-4 py-1.5 text-xs text-muted-foreground'
      )}
    >
      {banner !== null && <BannerContent banner={banner} onResume={resume} />}
    </div>
  )
}
