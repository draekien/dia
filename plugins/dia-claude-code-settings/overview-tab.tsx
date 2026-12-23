// @effect-diagnostics globalDate:off -- the health check age is compared against wall-clock time; no Effect runtime exists in the renderer.
// @effect-diagnostics asyncFunction:off -- React callbacks await the Promise-based window.dia bridge; no Effect runtime exists in the renderer.

import {
  type AdapterStatusJson,
  Button,
  formatWhen,
  SettingsRow,
  SettingsSectionHeading,
  Skeleton,
  useAdapterStatus
} from '@dia/renderer-plugin'
import { Duration } from 'effect'
import { FileIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'

/** The adapter id the Claude Code settings tabs read and write. */
export const ADAPTER = 'dia-claude-code'
const STALE_CHECK = Duration.minutes(5)

type Health = AdapterStatusJson['health']
const healthLabel = (health: Health, checking: boolean): string => {
  switch (health._tag) {
    case 'HealthNotChecked':
      return checking ? 'Checking…' : 'Not checked'
    case 'HealthNotInstalled':
      return 'Not installed'
    case 'HealthError':
      return "Can't run"
    case 'HealthUnknown':
      return 'Sign-in unknown'
    case 'HealthNotSignedIn':
      return 'Not signed in'
    case 'HealthReady':
      return 'Ready'
  }
}

const healthDetail = (health: Health): string | undefined => {
  switch (health._tag) {
    case 'HealthNotSignedIn':
      return 'Run `claude auth login` and try again.'
    case 'HealthError':
    case 'HealthUnknown':
      return health.message
    default:
      return undefined
  }
}

const versionOf = (health: Health): string | undefined =>
  'version' in health ? health.version : undefined

const installPathOf = (health: Health): string | undefined =>
  'installPath' in health ? health.installPath : undefined

const accountOf = (health: Health): string | undefined =>
  health._tag === 'HealthReady'
    ? [health.email, health.subscriptionType].filter((part) => part !== undefined).join(', ') ||
      'Signed in'
    : undefined

const checkedAtOf = (health: Health): string | undefined =>
  'checkedAt' in health ? health.checkedAt : undefined

const isStale = (health: Health): boolean => {
  const checkedAt = checkedAtOf(health)
  return (
    checkedAt !== undefined &&
    Date.now() - new Date(checkedAt).getTime() > Duration.toMillis(STALE_CHECK)
  )
}

function HealthSection({ status }: { readonly status: AdapterStatusJson | undefined }) {
  if (status === undefined) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
    )
  }
  const { health, checking, installPathOverride } = status
  const detail = healthDetail(health)
  const installPath = installPathOf(health) ?? installPathOverride
  const checkedAt = checkedAtOf(health)

  const change = async () => {
    const path = await window.dia.pickFile()
    if (path !== null) await window.dia.adapter.setInstallPath(ADAPTER, path)
  }

  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-2">
        <SettingsRow label="Status">
          <span className="flex items-baseline gap-2">
            <span>{healthLabel(health, checking)}</span>
            {checkedAt === undefined ? null : (
              <span className="text-xs text-muted-foreground tabular-nums">
                checked {formatWhen(checkedAt)}
              </span>
            )}
          </span>
        </SettingsRow>
        <SettingsRow label="Version">
          <span className="font-mono text-xs">{versionOf(health) ?? '—'}</span>
        </SettingsRow>
        <SettingsRow label="Account">{accountOf(health) ?? '—'}</SettingsRow>
        <SettingsRow label="Executable">
          <span className="flex flex-col gap-0.5">
            <span className="font-mono text-xs break-all" title={installPath ?? undefined}>
              {installPath ?? 'Not found'}
            </span>
            <span className="text-xs text-muted-foreground">
              {installPathOverride !== null
                ? 'Chosen by you'
                : installPathOf(health) === undefined
                  ? 'Searched PATH'
                  : 'Found on PATH'}
            </span>
          </span>
        </SettingsRow>
      </dl>
      {detail === undefined ? null : (
        <p className="max-h-32 overflow-y-auto font-mono text-xs break-words whitespace-pre-wrap text-foreground">
          {detail}
        </p>
      )}
      <div className="flex items-center gap-1">
        <Button size="sm" variant="outline" disabled={checking} onClick={() => void change()}>
          <FileIcon />
          Change
        </Button>
        {installPathOverride === null ? null : (
          <Button
            size="sm"
            variant="ghost"
            disabled={checking}
            onClick={() => void window.dia.adapter.setInstallPath(ADAPTER, null)}
          >
            Use PATH
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          loading={checking}
          onClick={() => void window.dia.adapter.checkHealth(ADAPTER)}
        >
          <RefreshCwIcon data-icon="inline-start" />
          Check
        </Button>
      </div>
    </div>
  )
}

/**
 * The Claude Code install status as one short label ("Ready", "Not installed", …), for the status
 * line of the Claude Code row in the adapter list. Renders nothing until the first status arrives.
 */
export function ClaudeCodeHealthLabel() {
  const status = useAdapterStatus(ADAPTER)
  if (status === undefined) return null
  return <span>{healthLabel(status.health, status.checking)}</span>
}

/**
 * The Overview tab of the Claude Code adapter: whether the install works and which executable it
 * runs. It re-checks the install on mount when the last check is more than five minutes old.
 * Render it inside a scrolling container; it sizes to its content.
 */
export function ClaudeCodeOverview() {
  const status = useAdapterStatus(ADAPTER)
  const checkedOnOpen = useRef(false)

  useEffect(() => {
    if (status === undefined || checkedOnOpen.current) return
    checkedOnOpen.current = true
    if (!status.checking && isStale(status.health)) void window.dia.adapter.checkHealth(ADAPTER)
  }, [status])

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-3" aria-labelledby="health-heading">
        <SettingsSectionHeading id="health-heading">Health</SettingsSectionHeading>
        <HealthSection status={status} />
      </section>
    </div>
  )
}
