// @effect-diagnostics globalDate:off -- the health check age is compared against wall-clock time; no Effect runtime exists in the renderer.
// @effect-diagnostics asyncFunction:off -- React callbacks await the Promise-based window.dia bridge; no Effect runtime exists in the renderer.

import {
  Button,
  callHost,
  formatWhen,
  SettingsRow,
  SettingsSectionHeading,
  Skeleton,
  useServiceAtom
} from '@dia/renderer-plugin'
import { CheckAdapterHealth, SetInstallPath } from '@dia-plugin/dia-agent-adapters/calls'
import type { AdapterStatus } from '@dia-plugin/dia-agent-adapters/models'
import { AgentAdaptersUiKey } from '@dia-plugin/dia-agent-adapters/ui'
import { DateTime, Duration, Effect } from 'effect'
import { FileIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'

/** The adapter id the Claude Code settings tabs read and write. */
export const ADAPTER = 'dia-claude-code'
const STALE_CHECK = Duration.minutes(5)
const ADAPTERS_PLUGIN = 'dia-agent-adapters'

/** Runs a call to the agent adapters plugin from an event handler, logging `action` when it fails. */
export const runAdapterCall = (
  action: string,
  call: Effect.Effect<unknown, { readonly _tag: string }>
): void => {
  Effect.runFork(
    call.pipe(
      Effect.catch((error) =>
        Effect.logWarning(`Could not ${action}`, { adapter: ADAPTER, reason: error._tag })
      )
    )
  )
}

const setInstallPath = (path: string | null) =>
  runAdapterCall(
    'set the install path',
    callHost(ADAPTERS_PLUGIN, SetInstallPath, { adapter: ADAPTER, path })
  )

const checkHealth = () =>
  runAdapterCall(
    'check the install',
    callHost(ADAPTERS_PLUGIN, CheckAdapterHealth, { adapter: ADAPTER })
  )

const useStatus = () => useServiceAtom(AgentAdaptersUiKey, (ui) => ui.status(ADAPTER), undefined)

type Health = AdapterStatus['health']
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

const checkedAtOf = (health: Health): DateTime.Utc | undefined =>
  'checkedAt' in health ? health.checkedAt : undefined

const isStale = (health: Health): boolean => {
  const checkedAt = checkedAtOf(health)
  return (
    checkedAt !== undefined &&
    Date.now() - DateTime.toEpochMillis(checkedAt) > Duration.toMillis(STALE_CHECK)
  )
}

function HealthSection({ status }: { readonly status: AdapterStatus | undefined }) {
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
    if (path !== null) setInstallPath(path)
  }

  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-2">
        <SettingsRow label="Status">
          <span className="flex items-baseline gap-2">
            <span>{healthLabel(health, checking)}</span>
            {checkedAt === undefined ? null : (
              <span className="text-xs text-muted-foreground tabular-nums">
                checked {formatWhen(DateTime.formatIso(checkedAt))}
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
            onClick={() => setInstallPath(null)}
          >
            Use PATH
          </Button>
        )}
        <Button size="sm" variant="ghost" loading={checking} onClick={checkHealth}>
          <RefreshCwIcon data-icon="inline-start" />
          Check
        </Button>
      </div>
    </div>
  )
}

/**
 * The Claude Code install status as one short label ("Ready", "Not installed", …), for the status
 * line beside the adapter picker. It re-checks the install on mount when the last check is more
 * than five minutes old, whichever tab is shown. Renders nothing until the first status arrives.
 */
export function ClaudeCodeHealthLabel() {
  const status = useStatus()
  const checkedOnOpen = useRef(false)

  useEffect(() => {
    if (status === undefined || checkedOnOpen.current) return
    checkedOnOpen.current = true
    if (!status.checking && isStale(status.health)) checkHealth()
  }, [status])

  if (status === undefined) return null
  return <span>{healthLabel(status.health, status.checking)}</span>
}

/**
 * The Overview tab of the Claude Code adapter: whether the install works and which executable it
 * runs. It sizes to its content.
 */
export function ClaudeCodeOverview() {
  const status = useStatus()

  return (
    <section className="flex flex-col gap-3" aria-labelledby="health-heading">
      <SettingsSectionHeading id="health-heading">Health</SettingsSectionHeading>
      <HealthSection status={status} />
    </section>
  )
}
