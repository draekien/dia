// @effect-diagnostics asyncFunction:off -- React callbacks await Effect.runPromise; components hold no Effect runtime.
import type { PluginServices } from '@dia/plugin'
import {
  Button,
  callHost,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  followHost,
  List,
  ListRow,
  ListRowAction,
  ListRowDescription,
  ListRowFact,
  ListRowLink,
  ListRowName,
  ListRowSubject,
  SettingsSectionHeading,
  Skeleton,
  Status,
  StatusMedia,
  StatusName,
  toast
} from '@dia/renderer-plugin'
import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Cause, Effect, Option, Result, Schema } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { EllipsisIcon } from 'lucide-react'
import { Fragment, useCallback, useRef, useState } from 'react'
import {
  ChosenWorktreesFolder,
  DeleteLeftover,
  DiscardWorktree,
  FollowWorktreesFolder,
  KeepWorktree,
  type LedgerEntry,
  type LedgerState,
  SetWorktreesFolder,
  WatchWorktrees,
  type WorktreesFolder
} from './calls'
import { isWindows, LockHoldersPopover } from './lock-holders-popover'

/** Makes the atom that follows the ledger's rows for the `worktrees` renderer entry `ctx`. */
export const makeWorktreesAtom = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.make(followHost(ctx, WatchWorktrees, {}))

/** The atom {@link makeWorktreesAtom} makes; {@link WorktreesSettings} reads it. */
export type WorktreesAtom = ReturnType<typeof makeWorktreesAtom>

/** Makes the atom that follows the folder new worktrees are created in, for the renderer entry `ctx`. */
export const makeWorktreesFolderAtom = (ctx: Pick<PluginServices, 'name'>) =>
  Atom.make(followHost(ctx, FollowWorktreesFolder, {}))

/** The atom {@link makeWorktreesFolderAtom} makes; {@link WorktreesSettings} reads it. */
export type WorktreesFolderAtom = ReturnType<typeof makeWorktreesFolderAtom>

const plural = (count: number) => `${count} changed ${count === 1 ? 'file' : 'files'}`

const STATE_VIEW = {
  Active: { name: 'In use', word: 'in use', fill: 'half' },
  NeedsDecision: { name: 'Needs decision', word: 'waiting for your decision', fill: 'none' },
  Kept: { name: 'Kept', word: 'kept', fill: 'full' },
  Leftover: { name: 'Files left', word: 'left on disk', fill: 'half' },
  Removed: { name: 'Removed', word: 'removed', fill: 'full' }
} as const satisfies Record<LedgerState['_tag'], { name: string; word: string; fill: string }>

const changedFiles = (state: LedgerState): string =>
  state._tag === 'NeedsDecision' || state._tag === 'Kept' ? plural(state.changedFiles) : ''

type Action = typeof DiscardWorktree | typeof KeepWorktree | typeof DeleteLeftover

const failureTitle = (action: Action, branch: string): string => {
  if (action === DeleteLeftover) return `Could not delete the files of ${branch}`
  if (action === KeepWorktree) return `Could not keep ${branch}`
  return `Could not remove ${branch}`
}

const runAction = (ctx: Pick<PluginServices, 'name'>, action: Action, entry: LedgerEntry) =>
  Effect.gen(function* () {
    yield* Effect.logInfo('Worktree action', { action: action._tag, path: entry.info.path })
    const result = yield* Effect.result(callHost(ctx, action, { path: entry.info.path }))
    if (Result.isSuccess(result)) return
    yield* Effect.logWarning('Worktree action failed', {
      action: action._tag,
      reason: result.failure._tag
    })
    const failure = result.failure
    if (failure._tag === 'LeftoverNotDeleted' && isWindows()) return 'Locked'
    if (failure._tag === 'LedgerStateChanged') {
      toast.add({
        title: `${entry.info.branch} is now ${STATE_VIEW[failure.state._tag].word}`,
        description: 'The list shows its current state. Nothing was changed.',
        type: 'error'
      })
      return
    }
    toast.add({
      title: failureTitle(action, entry.info.branch),
      description:
        'reason' in failure ? <span className="font-mono">{failure.reason}</span> : failure.message,
      type: 'error'
    })
  })

const saveFolder = (ctx: Pick<PluginServices, 'name'>, folder: string | null) =>
  Effect.gen(function* () {
    yield* Effect.logInfo('Saving the worktree folder', { folder })
    const result = yield* Effect.result(callHost(ctx, SetWorktreesFolder, { folder }))
    if (Result.isSuccess(result)) return
    yield* Effect.logWarning('Could not save the worktree folder', {
      folder,
      reason: result.failure._tag
    })
    toast.add({
      title: 'Could not change the worktree folder',
      description: result.failure.message,
      type: 'error'
    })
  })

const isChosenFolder = Schema.is(ChosenWorktreesFolder)

const savePickedFolder = (ctx: Pick<PluginServices, 'name'>, picked: string) =>
  isChosenFolder(picked)
    ? saveFolder(ctx, picked)
    : Effect.gen(function* () {
        yield* Effect.logWarning('Picked a worktree folder that is not a local path', { picked })
        toast.add({
          title: 'Could not change the worktree folder',
          description:
            'dia cannot create worktrees in a network folder. Choose a folder on a local drive.',
          type: 'error'
        })
      })

const pathSegments = (path: string) => {
  let through = ''
  return path.split(/(?<=[\\/])/).map((segment) => {
    through += segment
    return { through, segment }
  })
}

function FolderControls({
  ctx,
  folder
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly folder: WorktreesFolder
}) {
  const choose = () =>
    void window.dia
      .pickDirectory(folder.path)
      .then((picked) =>
        picked === null ? undefined : Effect.runPromise(savePickedFolder(ctx, picked))
      )
      .catch((cause: unknown) =>
        Effect.runSync(Effect.logWarning('Could not open the worktree folder picker', { cause }))
      )
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="min-w-0 font-mono text-xs wrap-anywhere text-foreground">
        {pathSegments(folder.path).map(({ through, segment }) => (
          <Fragment key={through}>
            {segment}
            <wbr />
          </Fragment>
        ))}
      </span>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" variant="outline" onClick={choose}>
          Choose…
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!folder.chosen}
          onClick={() => void Effect.runPromise(saveFolder(ctx, null))}
        >
          Use default
        </Button>
      </div>
    </div>
  )
}

function WorktreeFolderSection({
  ctx,
  folderAtom
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly folderAtom: WorktreesFolderAtom
}) {
  const result = useAtomValue(folderAtom)
  return (
    <section className="flex flex-col gap-3" aria-labelledby="worktree-folder-heading">
      <div className="flex flex-col gap-1">
        <SettingsSectionHeading id="worktree-folder-heading">
          Worktree folder
        </SettingsSectionHeading>
        <p className="text-xs text-muted-foreground">
          New worktrees are created here. Existing worktrees stay where they are.
        </p>
      </div>
      {AsyncResult.match(result, {
        onInitial: () => <Skeleton className="h-8 w-full" aria-busy="true" />,
        onFailure: ({ cause }) => (
          <p className="text-sm text-destructive">{Cause.prettyErrors(cause)[0]?.message}</p>
        ),
        onSuccess: ({ value }) =>
          Option.match(value, {
            onNone: () => (
              <p className="text-sm text-muted-foreground">
                The worktrees plugin's host entry is not loaded.
              </p>
            ),
            onSome: (folder) => <FolderControls ctx={ctx} folder={folder} />
          })
      })}
    </section>
  )
}

function WorktreeRow({
  ctx,
  entry
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly entry: LedgerEntry
}) {
  const [pending, setPending] = useState(false)
  const [holdersLookup, setHoldersLookup] = useState<number | undefined>(undefined)
  const closeHolders = useCallback(() => setHoldersLookup(undefined), [])
  const deleteButton = useRef<HTMLButtonElement>(null)
  const act = async (action: Action) => {
    setPending(true)
    const outcome = await Effect.runPromise(runAction(ctx, action, entry))
      .catch(() => undefined)
      .finally(() => setPending(false))
    setHoldersLookup((count) => (outcome === 'Locked' ? (count ?? 0) + 1 : undefined))
  }
  const decidable = entry.state._tag === 'NeedsDecision'
  const discardable = decidable || entry.state._tag === 'Kept'
  const leftover = entry.state._tag === 'Leftover' ? entry.state.reason : undefined

  return (
    <ListRow value={entry.info.path}>
      <ListRowLink render={<div />} title={entry.info.path}>
        <ListRowSubject>
          <ListRowName className="font-mono">{entry.info.branch}</ListRowName>
          <ListRowDescription>{entry.owner.label}</ListRowDescription>
        </ListRowSubject>
        <ListRowFact>
          <Status>
            <StatusMedia fill={STATE_VIEW[entry.state._tag].fill} />
            <StatusName>{STATE_VIEW[entry.state._tag].name}</StatusName>
          </Status>
        </ListRowFact>
        {leftover === undefined ? (
          <ListRowFact narrow="hide" className="text-muted-foreground">
            {changedFiles(entry.state)}
          </ListRowFact>
        ) : (
          <ListRowFact narrow="hide" className="font-mono text-muted-foreground" title={leftover}>
            <span className="truncate">{leftover}</span>
          </ListRowFact>
        )}
      </ListRowLink>
      {leftover === undefined ? null : (
        <ListRowAction>
          <Button
            ref={deleteButton}
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void act(DeleteLeftover)}
          >
            {pending ? 'Deleting…' : 'Delete files'}
          </Button>
        </ListRowAction>
      )}
      {discardable ? (
        <ListRowAction>
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={pending}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Actions for ${entry.info.branch}`}
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                {decidable ? (
                  <DropdownMenuItem onClick={() => void act(KeepWorktree)}>Keep</DropdownMenuItem>
                ) : null}
                <DropdownMenuItem variant="destructive" onClick={() => void act(DiscardWorktree)}>
                  Remove
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ListRowAction>
      ) : null}
      {holdersLookup === undefined ? null : (
        <LockHoldersPopover
          key={holdersLookup}
          ctx={ctx}
          entry={entry}
          anchor={deleteButton}
          deleting={pending}
          onDeleteAgain={() => void act(DeleteLeftover)}
          onClose={closeHolders}
        />
      )}
    </ListRow>
  )
}

/**
 * The Worktrees page of the Settings dialog: every git worktree dia created, with the branch, who
 * it serves and its state. A worktree left with modified or untracked files offers Keep
 * and Remove; a kept one offers Remove; one whose folder is still on disk shows why and offers
 * Delete files. It follows `worktreesAtom` while shown; `ctx` is the `worktrees` renderer entry
 * the actions go through. Above the list, `folderAtom` shows the folder new worktrees are created
 * in, with Choose… and Use default.
 */
export function WorktreesSettings({
  ctx,
  worktreesAtom,
  folderAtom
}: {
  readonly ctx: Pick<PluginServices, 'name'>
  readonly worktreesAtom: WorktreesAtom
  readonly folderAtom: WorktreesFolderAtom
}) {
  const result = useAtomValue(worktreesAtom)
  const retry = useAtomRefresh(worktreesAtom)

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <WorktreeFolderSection ctx={ctx} folderAtom={folderAtom} />
      <section className="flex flex-col gap-4" aria-labelledby="worktrees-heading">
        <SettingsSectionHeading id="worktrees-heading">Worktrees</SettingsSectionHeading>
        {AsyncResult.match(result, {
          onInitial: () => <Skeleton className="h-24 w-full" aria-busy="true" />,
          onFailure: ({ cause }) => (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{Cause.prettyErrors(cause)[0]?.message}</p>
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            </div>
          ),
          onSuccess: ({ value }) =>
            Option.match(value, {
              onNone: () => (
                <p className="text-sm text-muted-foreground">
                  The worktrees plugin's host entry is not loaded.
                </p>
              ),
              onSome: (entries) =>
                entries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    dia has not created a worktree yet.
                  </p>
                ) : (
                  <List aria-labelledby="worktrees-heading">
                    {entries.map((entry) => (
                      <WorktreeRow key={entry.info.path} ctx={ctx} entry={entry} />
                    ))}
                  </List>
                )
            })
        })}
      </section>
    </div>
  )
}
