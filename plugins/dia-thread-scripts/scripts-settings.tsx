import type { Project } from '@dia/plugin'
import {
  Button,
  callHost,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  followHost,
  Input,
  Label,
  List,
  ListRow,
  ListRowAction,
  ListRowDescription,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSectionHeading,
  Skeleton,
  Switch,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  toast
} from '@dia/renderer-plugin'
import { useAtomValue } from '@effect/atom-react'
import { Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { EllipsisIcon, PlusIcon } from 'lucide-react'
import { useId, useState } from 'react'
import {
  AsyncSetup,
  BlockingSetup,
  FollowProjectScripts,
  ManualOnly,
  type ProjectScripts,
  ScriptId,
  type ScriptTrigger,
  SetProjectScripts,
  Teardown,
  THREAD_SCRIPTS_PLUGIN,
  type ThreadScript
} from './calls'

const scriptsAtom = Atom.family((projectId: Project['projectId']) =>
  Atom.make(followHost(THREAD_SCRIPTS_PLUGIN, FollowProjectScripts, { projectId }))
)

type TriggerTag = ScriptTrigger['_tag']

const TRIGGER_CHOICES: ReadonlyArray<{ readonly tag: TriggerTag; readonly label: string }> = [
  { tag: 'BlockingSetup', label: 'When a thread starts, before its messages send' },
  { tag: 'AsyncSetup', label: 'When a thread starts, alongside the agent' },
  { tag: 'Teardown', label: 'When a thread is archived or deleted' },
  { tag: 'ManualOnly', label: 'Only from its Run button' }
]

const TRIGGER_FACT: Record<TriggerTag, string> = {
  BlockingSetup: 'Before messages',
  AsyncSetup: 'Alongside agent',
  Teardown: 'On archive or delete',
  ManualOnly: 'Run button only'
}

const triggerLabel = (tag: TriggerTag) =>
  TRIGGER_CHOICES.find((choice) => choice.tag === tag)?.label ?? tag

const save = (project: Project, scripts: ProjectScripts) =>
  Effect.runFork(
    callHost(THREAD_SCRIPTS_PLUGIN, SetProjectScripts, {
      projectId: project.projectId,
      scripts
    }).pipe(
      Effect.tap(() =>
        Effect.logInfo('Saved thread scripts', {
          projectId: project.projectId,
          scripts: scripts.length
        })
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          toast.add({
            title: `Could not save the thread scripts of ${project.displayName}`,
            description: error._tag,
            type: 'error'
          })
        }).pipe(
          Effect.andThen(
            Effect.logWarning('Could not save thread scripts', {
              projectId: project.projectId,
              reason: error._tag
            })
          )
        )
      )
    )
  )

const moved = (scripts: ProjectScripts, index: number, by: -1 | 1): ProjectScripts => {
  const target = index + by
  if (target < 0 || target >= scripts.length) return scripts
  const next = [...scripts]
  const [script] = next.splice(index, 1)
  if (script !== undefined) next.splice(target, 0, script)
  return next
}

interface Draft {
  readonly name: string
  readonly command: string
  readonly trigger: TriggerTag
  readonly stopOnFailure: boolean
  readonly worktreeOnly: boolean
}

const NEW_DRAFT: Draft = {
  name: '',
  command: '',
  trigger: 'BlockingSetup',
  stopOnFailure: true,
  worktreeOnly: true
}

const draftOf = (script: ThreadScript): Draft => ({
  name: script.name,
  command: script.command,
  trigger: script.trigger._tag,
  stopOnFailure: script.trigger._tag !== 'BlockingSetup' || script.trigger.onFailure === 'Stop',
  worktreeOnly: script.worktreeOnly
})

const triggerOf = (draft: Draft): ScriptTrigger => {
  switch (draft.trigger) {
    case 'BlockingSetup':
      return BlockingSetup.make({ onFailure: draft.stopOnFailure ? 'Stop' : 'Continue' })
    case 'AsyncSetup':
      return AsyncSetup.make({})
    case 'Teardown':
      return Teardown.make({})
    case 'ManualOnly':
      return ManualOnly.make({})
  }
}

const scriptOf = (id: ScriptId, draft: Draft): ThreadScript => ({
  id,
  name: draft.name.trim(),
  command: draft.command.trim(),
  worktreeOnly: draft.worktreeOnly,
  trigger: triggerOf(draft)
})

function ScriptDialog({
  editing,
  onSave,
  onClose
}: {
  readonly editing: ThreadScript | undefined
  readonly onSave: (script: ThreadScript) => void
  readonly onClose: () => void
}) {
  const [draft, setDraft] = useState(editing === undefined ? NEW_DRAFT : draftOf(editing))
  const ids = {
    name: useId(),
    command: useId(),
    trigger: useId(),
    failure: useId(),
    worktree: useId()
  }
  const complete = draft.name.trim() !== '' && draft.command.trim() !== ''
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!complete) return
            // @effect-diagnostics-next-line cryptoRandomUUID:off -- a React handler outside any Effect; the id only has to be unique.
            const id = editing?.id ?? ScriptId.make(crypto.randomUUID())
            onSave(scriptOf(id, draft))
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editing === undefined ? 'Add a thread script' : `Edit ${editing.name}`}
            </DialogTitle>
            <DialogDescription>
              dia runs the command in the thread's folder, with{' '}
              <code className="font-mono">DIA_PROJECT_ROOT</code>,{' '}
              <code className="font-mono">DIA_THREAD_ID</code> and{' '}
              <code className="font-mono">DIA_WORKTREE_PATH</code> set.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.name}>Name</Label>
            <Input
              id={ids.name}
              placeholder="Install"
              value={draft.name}
              autoFocus
              onChange={(event) => change({ name: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.command}>Command</Label>
            <Textarea
              id={ids.command}
              className="min-h-20 font-mono"
              placeholder="pnpm install"
              value={draft.command}
              onChange={(event) => change({ command: event.target.value })}
            />
            <p className="text-xs text-ink-muted">
              Runs in PowerShell on Windows, in your shell elsewhere.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label id={ids.trigger}>Runs</Label>
            <Select
              value={draft.trigger}
              onValueChange={(next) => {
                if (next !== null) change({ trigger: next as TriggerTag })
              }}
            >
              <SelectTrigger className="w-full" aria-labelledby={ids.trigger}>
                <SelectValue>{triggerLabel(draft.trigger)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {TRIGGER_CHOICES.map((choice) => (
                    <SelectItem key={choice.tag} value={choice.tag}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          {draft.trigger === 'BlockingSetup' ? (
            <div className="flex flex-col gap-1.5">
              <Label id={ids.failure}>If it fails</Label>
              <ToggleGroup
                value={[draft.stopOnFailure ? 'Stop' : 'Continue']}
                onValueChange={([next]) => {
                  if (next !== undefined) change({ stopOnFailure: next === 'Stop' })
                }}
                variant="outline"
                size="sm"
                aria-labelledby={ids.failure}
              >
                <ToggleGroupItem value="Stop">Stop and hold messages</ToggleGroupItem>
                <ToggleGroupItem value="Continue">Run the next script</ToggleGroupItem>
              </ToggleGroup>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={ids.worktree}>Only in worktrees</Label>
              <span className="text-xs text-ink-muted">
                Skip it in threads that work in the project's own checkout
              </span>
            </div>
            <Switch
              id={ids.worktree}
              checked={draft.worktreeOnly}
              onCheckedChange={(checked) => change({ worktreeOnly: checked })}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!complete}>
              {editing === undefined ? 'Add script' : 'Save script'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ScriptRow({
  script,
  index,
  count,
  onEdit,
  onMove,
  onRemove
}: {
  readonly script: ThreadScript
  readonly index: number
  readonly count: number
  readonly onEdit: () => void
  readonly onMove: (by: -1 | 1) => void
  readonly onRemove: () => void
}) {
  return (
    <ListRow value={script.id}>
      <ListRowLink render={<div />} title={script.command}>
        <ListRowSubject>
          <ListRowName>{script.name}</ListRowName>
          <ListRowDescription className="font-mono">{script.command}</ListRowDescription>
        </ListRowSubject>
        <ListRowFact className="text-xs text-ink-muted">
          {TRIGGER_FACT[script.trigger._tag]}
        </ListRowFact>
        <ListRowFact narrow="hide" className="text-xs text-ink-muted">
          {script.worktreeOnly ? 'Worktrees only' : 'All threads'}
        </ListRowFact>
      </ListRowLink>
      <ListRowAction>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${script.name}`} />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>
              <DropdownMenuItem disabled={index === 0} onClick={() => onMove(-1)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onClick={() => onMove(1)}>
                Move down
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                Remove
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ListRowAction>
    </ListRow>
  )
}

type Editing =
  | { readonly _tag: 'Closed' }
  | { readonly _tag: 'Open'; readonly script: ThreadScript | undefined }

/**
 * The "Thread scripts" section of a project's page in Settings › Projects: the commands dia runs
 * in the project's threads' folders, in order, with add, edit, reorder and remove, saved as they
 * change.
 */
export function ThreadScriptsSection({ project }: { readonly project: Project }) {
  const result = useAtomValue(scriptsAtom(project.projectId))
  const scripts = AsyncResult.isSuccess(result) ? Option.getOrUndefined(result.value) : undefined
  const [editing, setEditing] = useState<Editing>({ _tag: 'Closed' })
  const close = () => setEditing({ _tag: 'Closed' })
  return (
    <section className="flex flex-col gap-4" aria-labelledby="thread-scripts-heading">
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <SettingsSectionHeading id="thread-scripts-heading">
            Thread scripts
          </SettingsSectionHeading>
          <p className="text-xs text-ink-muted">
            Commands dia runs in a thread's folder when the thread starts or ends, in this order.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={scripts === undefined}
          onClick={() => setEditing({ _tag: 'Open', script: undefined })}
        >
          <PlusIcon data-icon="inline-start" />
          Add script
        </Button>
      </div>
      {scripts === undefined ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : scripts.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No scripts yet. Add one to install dependencies or start a dev server in each new thread.
        </p>
      ) : (
        <List aria-labelledby="thread-scripts-heading">
          {scripts.map((script, index) => (
            <ScriptRow
              key={script.id}
              script={script}
              index={index}
              count={scripts.length}
              onEdit={() => setEditing({ _tag: 'Open', script })}
              onMove={(by) => save(project, moved(scripts, index, by))}
              onRemove={() =>
                save(
                  project,
                  scripts.filter((other) => other.id !== script.id)
                )
              }
            />
          ))}
        </List>
      )}
      {editing._tag === 'Open' && scripts !== undefined ? (
        <ScriptDialog
          editing={editing.script}
          onClose={close}
          onSave={(saved) => {
            const exists = scripts.some((other) => other.id === saved.id)
            save(
              project,
              exists
                ? scripts.map((other) => (other.id === saved.id ? saved : other))
                : [...scripts, saved]
            )
            close()
          }}
        />
      ) : null}
    </section>
  )
}
