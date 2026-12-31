import {
  Button,
  callHost,
  Input,
  List,
  type ListInstance,
  ListRow,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  SettingsRow,
  SettingsSectionHeading,
  Skeleton,
  useListKeyboard,
  useListRow
} from '@dia/renderer-plugin'
// @effect-diagnostics asyncFunction:off -- React callbacks await the Promise each call runs to.
import { Cause, Effect } from 'effect'
import { ShieldAlertIcon, UploadIcon } from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { GetMetaRepo, PushMetaRepo, SetMetaRemote } from './calls'
import {
  MetaRepoFailed,
  type MetaRepoPushResult,
  type MetaRepoStateResult,
  type SecretFinding
} from './contract'

const PLUGIN = 'dia-meta'
const SHORT_SHA_LENGTH = 7

const failedCall = (cause: Cause.Cause<{ readonly _tag: string }>) => {
  const notServing = cause.reasons.some(
    (reason) => Cause.isFailReason(reason) && reason.error._tag === 'PluginNotServing'
  )
  return Effect.logWarning('A meta repo call failed', { cause }).pipe(
    Effect.as(
      MetaRepoFailed.make({
        message: notServing
          ? 'The meta plugin is not loaded.'
          : 'The meta repo call failed unexpectedly.'
      })
    )
  )
}

const readState = () =>
  callHost(PLUGIN, GetMetaRepo, {}).pipe(Effect.catchCause(failedCall), Effect.runPromise)

const saveRemote = (url: string) =>
  callHost(PLUGIN, SetMetaRemote, { url }).pipe(Effect.catchCause(failedCall), Effect.runPromise)

const pushRepo = () =>
  callHost(PLUGIN, PushMetaRepo, {}).pipe(Effect.catchCause(failedCall), Effect.runPromise)

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

const findingKey = (finding: SecretFinding): string =>
  `${finding.commit}:${finding.file ?? ''}:${finding.line}`

function FindingRow({
  list,
  finding
}: {
  readonly list: ListInstance
  readonly finding: SecretFinding
}) {
  const row = useListRow(list, findingKey(finding))
  const location =
    finding.file === null
      ? `commit message, line ${finding.line}`
      : `${finding.file}:${finding.line}`
  return (
    <ListRow {...row.rowProps}>
      <ListRowLink {...row.linkProps} render={<div />}>
        <ListRowSubject>
          <ListRowName>{finding.description}</ListRowName>
        </ListRowSubject>
        <ListRowFact className="font-mono text-xs text-muted-foreground tabular-nums">
          <span title={`Commit ${finding.commit}`}>
            {finding.commit.slice(0, SHORT_SHA_LENGTH)}
          </span>
        </ListRowFact>
        <ListRowFact className="font-mono text-xs text-muted-foreground">
          <span className="break-all" title={location}>
            {location}
          </span>
        </ListRowFact>
      </ListRowLink>
    </ListRow>
  )
}

function PushOutcome({ result }: { readonly result: MetaRepoPushResult }) {
  const list = useListKeyboard()
  switch (result._tag) {
    case 'MetaRepoPushed':
      return (
        <p className="text-sm text-foreground">
          {result.commitCount === 0
            ? 'The remote already had every commit of '
            : `Pushed ${plural(result.commitCount, 'commit')} of `}
          <span className="font-mono text-xs">{result.branch}</span> to{' '}
          <span className="font-mono text-xs break-all">{result.remoteUrl}</span>.
        </p>
      )
    case 'MetaRepoPushRefused':
      return (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-sm text-destructive">
            <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Push refused. dia found {plural(result.findings.length, 'possible secret')} in the
              commits to push, and sent nothing.
            </span>
          </p>
          <List {...list.getListProps()} aria-label="Findings">
            {result.findings.map((finding) => (
              <FindingRow key={findingKey(finding)} list={list} finding={finding} />
            ))}
          </List>
          <p className="text-xs text-muted-foreground">
            A later commit that deletes the value does not help: the commit that added it would
            still be pushed. Rewrite the commits that add it, then push again.
          </p>
        </div>
      )
    case 'MetaRepoFailed':
      return <p className="text-sm break-words text-destructive">{result.message}</p>
  }
}

function RemoteSection({
  state,
  onChange
}: {
  readonly state: MetaRepoStateResult | undefined
  readonly onChange: (next: MetaRepoStateResult) => void
}) {
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const errorId = useId()

  if (state === undefined) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
    )
  }
  if (state._tag === 'MetaRepoFailed') {
    return <p className="text-sm text-muted-foreground">{state.message}</p>
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    const next = await saveRemote(url).finally(() => setSaving(false))
    setError(next._tag === 'MetaRepoFailed' ? next.message : undefined)
    if (next._tag === 'MetaRepoFailed') return
    setUrl('')
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-2">
        <SettingsRow label="Remote">
          {state.remoteUrl === null ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <span className="font-mono text-xs break-all">{state.remoteUrl}</span>
          )}
        </SettingsRow>
        <SettingsRow label="Branch">
          {state.branch === null ? (
            <span className="text-muted-foreground">No branch checked out</span>
          ) : (
            <span className="font-mono text-xs">{state.branch}</span>
          )}
        </SettingsRow>
      </dl>
      <form className="flex flex-col gap-1.5" onSubmit={(event) => void submit(event)}>
        <div className="flex items-center gap-2">
          <Input
            value={url}
            onChange={(event) => {
              setUrl(event.target.value)
              setError(undefined)
            }}
            placeholder="git@github.com:you/dia-meta.git"
            aria-label={state.remoteUrl === null ? 'Remote URL' : 'New remote URL'}
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : errorId}
            spellCheck={false}
            autoComplete="off"
            className="h-8 font-mono text-xs md:text-xs"
          />
          <Button type="submit" variant="outline" loading={saving} disabled={url.trim() === ''}>
            {state.remoteUrl === null ? 'Add remote' : 'Change remote'}
          </Button>
        </div>
        {error === undefined ? null : (
          <p id={errorId} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </form>
      <p className="text-xs text-muted-foreground">
        dia pushes with your own git credentials, from a credential helper or an ssh agent.
      </p>
    </div>
  )
}

function PushSection({ state }: { readonly state: MetaRepoStateResult | undefined }) {
  const [pushing, setPushing] = useState(false)
  const [result, setResult] = useState<MetaRepoPushResult | undefined>(undefined)
  const ready = state?._tag === 'MetaRepoState' && state.remoteUrl !== null

  const push = async () => {
    setPushing(true)
    setResult(await pushRepo().finally(() => setPushing(false)))
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Before every push, dia scans the commits the remote does not have yet for API keys, tokens,
        private keys and passwords, and refuses the push when it finds one.
      </p>
      <div>
        <Button loading={pushing} disabled={!ready} onClick={() => void push()}>
          <UploadIcon data-icon="inline-start" />
          {pushing ? 'Scanning and pushing' : 'Push'}
        </Button>
      </div>
      <div aria-live="polite">{result === undefined ? null : <PushOutcome result={result} />}</div>
    </div>
  )
}

/**
 * The Meta repo settings page: the meta repo's remote and branch, a field that adds or changes
 * the remote, and a Push button that scans the unpushed commits for secrets and pushes the branch
 * when they hold none, showing each finding by rule, file, line and commit when it refuses. It
 * reads the state from dia-meta's Host entry on mount. Render it inside a scrolling container.
 */
export function MetaRepoSettings() {
  const [state, setState] = useState<MetaRepoStateResult | undefined>(undefined)

  useEffect(() => {
    let current = true
    void readState().then((next) => {
      if (current) setState(next)
    })
    return () => {
      current = false
    }
  }, [])

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <section className="flex flex-col gap-3" aria-labelledby="meta-remote-heading">
        <SettingsSectionHeading id="meta-remote-heading">Remote</SettingsSectionHeading>
        <RemoteSection state={state} onChange={setState} />
      </section>
      {state?._tag === 'MetaRepoFailed' ? null : (
        <section className="flex flex-col gap-3 border-t pt-6" aria-labelledby="meta-push-heading">
          <SettingsSectionHeading id="meta-push-heading">Push</SettingsSectionHeading>
          <PushSection
            key={state?._tag === 'MetaRepoState' ? (state.remoteUrl ?? '') : ''}
            state={state}
          />
        </section>
      )}
    </div>
  )
}
