import type { PluginServices } from '@dia/plugin'
import {
  callHost,
  followHost,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading,
  Skeleton,
  ToggleGroup,
  ToggleGroupItem
} from '@dia/renderer-plugin'
import type { Project } from '@dia-plugin/dia-workspace/workspace'
import { useAtomValue } from '@effect/atom-react'
import { Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { type ReactNode, useId, useState } from 'react'
import {
  FollowWorkspaceSettings,
  NamedBase,
  type NewThreadWorkspace,
  type ProjectWorkspaceOverride,
  RepositoryDefaultBase,
  SetProjectWorkspaceOverride,
  SetWorkspaceDefaults,
  WORKTREES_PLUGIN,
  type WorkspaceDefaults,
  type WorkspaceSettings,
  type WorktreeBaseSetting
} from './calls'
import { useBranchList } from './hooks/use-branch-list'

/** Makes the atom that follows the saved new-thread workspace settings for the `dia-worktrees` renderer entry `ctx`. */
export const makeWorkspaceSettingsAtom = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.make(followHost(ctx, FollowWorkspaceSettings, {}))

/** The atom {@link makeWorkspaceSettingsAtom} makes; the new-thread settings sections read it. */
export type WorkspaceSettingsAtom = ReturnType<typeof makeWorkspaceSettingsAtom>

const REPOSITORY_DEFAULT_LABEL = 'Repository default (origin/HEAD)'
const INHERIT = 'inherit'
const REPOSITORY = 'repository'
const BRANCH_PREFIX = 'branch:'

const baseLabel = (base: WorktreeBaseSetting): string =>
  base._tag === 'NamedBase' ? base.name : REPOSITORY_DEFAULT_LABEL

const saveDefaults = (defaults: WorkspaceDefaults) =>
  Effect.runFork(
    callHost(WORKTREES_PLUGIN, SetWorkspaceDefaults, { defaults }).pipe(
      Effect.tap(() => Effect.logInfo('Saved the new-thread workspace defaults', defaults)),
      Effect.catch((error) =>
        Effect.logWarning('Could not save the new-thread workspace defaults', {
          reason: error._tag
        })
      )
    )
  )

const saveOverride = (project: Project, override: ProjectWorkspaceOverride) =>
  Effect.runFork(
    callHost(WORKTREES_PLUGIN, SetProjectWorkspaceOverride, {
      projectId: project.projectId,
      override
    }).pipe(
      Effect.tap(() =>
        Effect.logInfo('Saved a project new-thread workspace override', {
          projectId: project.projectId,
          override
        })
      ),
      Effect.catch((error) =>
        Effect.logWarning('Could not save a project new-thread workspace override', {
          projectId: project.projectId,
          reason: error._tag
        })
      )
    )
  )

function SettingField({
  label,
  description,
  children
}: {
  readonly label: string
  readonly description: string
  readonly children: (labelId: string) => ReactNode
}) {
  const labelId = useId()
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,auto)] sm:gap-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={labelId} className="text-sm text-foreground">
          {label}
        </span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-2">{children(labelId)}</div>
    </div>
  )
}

function WorkspaceToggle({
  labelId,
  value,
  inherited,
  onChange
}: {
  readonly labelId: string
  readonly value: NewThreadWorkspace | null
  readonly inherited?: NewThreadWorkspace
  readonly onChange: (workspace: NewThreadWorkspace | null) => void
}) {
  return (
    <ToggleGroup
      value={[value ?? INHERIT]}
      onValueChange={([next]) => {
        if (next === undefined) return
        onChange(next === INHERIT ? null : (next as NewThreadWorkspace))
      }}
      variant="outline"
      size="sm"
      aria-labelledby={labelId}
    >
      {inherited === undefined ? null : (
        <ToggleGroupItem value={INHERIT}>dia default ({inherited})</ToggleGroupItem>
      )}
      <ToggleGroupItem value="Checkout">Checkout</ToggleGroupItem>
      <ToggleGroupItem value="Worktree">Worktree</ToggleGroupItem>
    </ToggleGroup>
  )
}

/**
 * A text field for a branch name: it saves the trimmed text on blur or Enter when it is not empty,
 * and puts back `saved` and calls `onCancel` on Escape or when left empty or unchanged.
 */
function BranchNameInput({
  labelId,
  saved,
  onSave,
  onCancel
}: {
  readonly labelId: string
  readonly saved: string
  readonly onSave: (name: string) => void
  readonly onCancel: () => void
}) {
  const [text, setText] = useState(saved)
  const cancel = () => {
    setText(saved)
    onCancel()
  }
  const commit = () => {
    const name = text.trim()
    if (name === '' || name === saved) {
      cancel()
      return
    }
    onSave(name)
  }
  return (
    <Input
      aria-labelledby={labelId}
      placeholder="origin/develop"
      className="font-mono"
      value={text}
      autoFocus={saved === ''}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') {
          event.stopPropagation()
          cancel()
        }
      }}
    />
  )
}

function DefaultBaseField({
  labelId,
  base,
  onChange
}: {
  readonly labelId: string
  readonly base: WorktreeBaseSetting
  readonly onChange: (base: WorktreeBaseSetting) => void
}) {
  const [naming, setNaming] = useState(false)
  const kind = naming ? 'NamedBase' : base._tag
  return (
    <>
      <Select
        value={kind}
        onValueChange={(next) => {
          if (next === 'NamedBase') setNaming(true)
          if (next === 'RepositoryDefaultBase') {
            setNaming(false)
            onChange(RepositoryDefaultBase.make({}))
          }
        }}
      >
        <SelectTrigger className="w-full" aria-labelledby={labelId}>
          <SelectValue>
            {kind === 'NamedBase' ? 'Branch name' : REPOSITORY_DEFAULT_LABEL}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="RepositoryDefaultBase">{REPOSITORY_DEFAULT_LABEL}</SelectItem>
            <SelectItem value="NamedBase">Branch name</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      {kind === 'NamedBase' ? (
        <BranchNameInput
          key={base._tag === 'NamedBase' ? base.name : ''}
          labelId={labelId}
          saved={base._tag === 'NamedBase' ? base.name : ''}
          onSave={(name) => {
            setNaming(false)
            onChange(NamedBase.make({ name }))
          }}
          onCancel={() => setNaming(false)}
        />
      ) : null}
    </>
  )
}

const settingsOf = (result: Atom.Type<WorkspaceSettingsAtom>): WorkspaceSettings | undefined =>
  AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined

function Loading() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
    </div>
  )
}

/**
 * The "New threads" section of Settings › Threads: dia's default workspace for a new thread (the
 * checkout or a worktree) and the branch a new worktree starts from, saved as they change.
 * `settingsAtom` comes from {@link makeWorkspaceSettingsAtom}.
 */
export function WorkspaceDefaultsSection({
  settingsAtom
}: {
  readonly settingsAtom: WorkspaceSettingsAtom
}) {
  const settings = settingsOf(useAtomValue(settingsAtom))
  return (
    <section className="flex flex-col gap-4" aria-labelledby="new-threads-heading">
      <div className="flex flex-col gap-1">
        <SettingsSectionHeading id="new-threads-heading">New threads</SettingsSectionHeading>
        <p className="text-xs text-muted-foreground">
          Where a new thread in a git project works. A project can override these on its page in
          Settings › Projects.
        </p>
      </div>
      {settings === undefined ? (
        <Loading />
      ) : (
        <>
          <SettingField label="Workspace" description="Where a new thread works">
            {(labelId) => (
              <WorkspaceToggle
                labelId={labelId}
                value={settings.defaults.workspace}
                onChange={(workspace) => {
                  if (workspace !== null) saveDefaults({ ...settings.defaults, workspace })
                }}
              />
            )}
          </SettingField>
          <SettingField
            label="Worktree base"
            description="The branch a new worktree starts from. A project without the named branch uses its repository default."
          >
            {(labelId) => (
              <DefaultBaseField
                labelId={labelId}
                base={settings.defaults.base}
                onChange={(base) => saveDefaults({ ...settings.defaults, base })}
              />
            )}
          </SettingField>
        </>
      )}
    </section>
  )
}

const baseValue = (base: WorktreeBaseSetting | null): string =>
  base === null
    ? INHERIT
    : base._tag === 'RepositoryDefaultBase'
      ? REPOSITORY
      : `${BRANCH_PREFIX}${base.name}`

const baseOfValue = (value: string): WorktreeBaseSetting | null =>
  value === INHERIT
    ? null
    : value === REPOSITORY
      ? RepositoryDefaultBase.make({})
      : NamedBase.make({ name: value.slice(BRANCH_PREFIX.length) })

function ProjectBaseField({
  labelId,
  project,
  base,
  inherited,
  onChange
}: {
  readonly labelId: string
  readonly project: Project
  readonly base: WorktreeBaseSetting | null
  readonly inherited: WorktreeBaseSetting
  readonly onChange: (base: WorktreeBaseSetting | null) => void
}) {
  const branches = useBranchList(project.directory)
  const names = branches._tag === 'Loaded' ? branches.list.branches.map((b) => b.name) : []
  const savedName = base?._tag === 'NamedBase' ? base.name : null
  const missing = savedName !== null && branches._tag === 'Loaded' && !names.includes(savedName)
  const listed = savedName === null || names.includes(savedName) ? names : [savedName, ...names]
  const inheritLabel = `dia default (${baseLabel(inherited)})`
  const display =
    base === null ? inheritLabel : savedName === null ? REPOSITORY_DEFAULT_LABEL : savedName
  return (
    <>
      <Select
        value={baseValue(base)}
        onValueChange={(next) => {
          if (next !== null) onChange(baseOfValue(next))
        }}
      >
        <SelectTrigger className="w-full" aria-labelledby={labelId}>
          <SelectValue>{display}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={INHERIT}>{inheritLabel}</SelectItem>
            <SelectItem value={REPOSITORY}>{REPOSITORY_DEFAULT_LABEL}</SelectItem>
          </SelectGroup>
          {listed.length === 0 ? null : (
            <SelectGroup>
              <SelectLabel>Branches</SelectLabel>
              {listed.map((name) => (
                <SelectItem key={name} value={`${BRANCH_PREFIX}${name}`}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>
      {missing ? (
        <p className="text-xs text-muted-foreground">
          {savedName} is not in this project; new worktrees start from the repository default.
        </p>
      ) : null}
      {branches._tag === 'Failed' ? (
        <p className="text-xs text-muted-foreground">Could not read branches: {branches.reason}</p>
      ) : null}
    </>
  )
}

/**
 * The "New threads" section of a git project's page in Settings › Projects: the project's own
 * workspace and worktree base for new threads, each either dia's default (named with its current
 * value) or an override, saved as they change. Renders nothing for a project that is not a git
 * repository. `settingsAtom` comes from {@link makeWorkspaceSettingsAtom}.
 */
export function ProjectWorkspaceSection({
  project,
  settingsAtom
}: {
  readonly project: Project
  readonly settingsAtom: WorkspaceSettingsAtom
}) {
  const settings = settingsOf(useAtomValue(settingsAtom))
  if (!project.isGitRepo) return null
  const override = settings?.projects[project.projectId] ?? { workspace: null, base: null }
  return (
    <section className="flex flex-col gap-4" aria-labelledby="project-new-threads-heading">
      <div className="flex flex-col gap-1">
        <SettingsSectionHeading id="project-new-threads-heading">
          New threads
        </SettingsSectionHeading>
        <p className="text-xs text-muted-foreground">
          Where a new thread in {project.displayName} works. dia default follows Settings › Threads.
        </p>
      </div>
      {settings === undefined ? (
        <Loading />
      ) : (
        <>
          <SettingField label="Workspace" description="Where a new thread works">
            {(labelId) => (
              <WorkspaceToggle
                labelId={labelId}
                value={override.workspace}
                inherited={settings.defaults.workspace}
                onChange={(workspace) => saveOverride(project, { ...override, workspace })}
              />
            )}
          </SettingField>
          <SettingField label="Worktree base" description="The branch a new worktree starts from">
            {(labelId) => (
              <ProjectBaseField
                labelId={labelId}
                project={project}
                base={override.base}
                inherited={settings.defaults.base}
                onChange={(base) => saveOverride(project, { ...override, base })}
              />
            )}
          </SettingField>
        </>
      )}
    </section>
  )
}
