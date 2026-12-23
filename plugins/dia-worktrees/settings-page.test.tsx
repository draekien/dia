// @vitest-environment jsdom
import { Toaster } from '@dia/renderer-plugin'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Active,
  Kept,
  LedgerEntry,
  type LedgerState,
  LedgerStateChanged,
  Leftover,
  LeftoverDeletionRefused,
  LeftoverNotDeleted,
  NeedsDecision,
  Removed,
  type WorktreesFolder
} from './calls'
import { makeWorktreesAtom, makeWorktreesFolderAtom, WorktreesSettings } from './settings-page'

const ctx = { name: 'worktrees' }

const encodeList = Schema.encodeSync(Schema.toCodecJson(Schema.Array(LedgerEntry)))
const encodeChanged = Schema.encodeSync(Schema.toCodecJson(LedgerStateChanged))
const encodeNotDeleted = Schema.encodeSync(Schema.toCodecJson(LeftoverNotDeleted))
const encodeRefused = Schema.encodeSync(Schema.toCodecJson(LeftoverDeletionRefused))
const LOCKED = 'EBUSY: resource busy or locked, rmdir'

const entry = (name: string, label: string, state: LedgerState): LedgerEntry => ({
  info: { path: `/trees/${name}`, branch: `dia/${name}`, sourceRepo: '/repo' },
  owner: { paneId: 'p', label },
  state,
  updatedAt: 0
})

const DEFAULT_FOLDER: WorktreesFolder = { path: 'C:\\dia\\trees', chosen: false }

type FolderAnswer =
  | { readonly _tag: 'Serves'; readonly folder: WorktreesFolder }
  | { readonly _tag: 'Pending' }
  | { readonly _tag: 'NotServing' }
  | { readonly _tag: 'Fails' }

const subscriptionFailure = (error: unknown) => ({ _tag: 'PluginSubscriptionFailure', error })

const answerFolder = (
  answer: FolderAnswer,
  onValue: (v: unknown) => void,
  onEnd: (end: unknown) => void
) => {
  if (answer._tag === 'Serves') onValue(answer.folder)
  if (answer._tag === 'NotServing')
    onEnd(
      subscriptionFailure({
        _tag: 'PluginNotServing',
        plugin: 'worktrees',
        tag: 'FollowWorktreesFolder',
        message: 'not loaded'
      })
    )
  if (answer._tag === 'Fails')
    onEnd(subscriptionFailure({ _tag: 'PluginCallFailed', error: 'host exploded' }))
}

const installHost = (
  list: ReadonlyArray<LedgerEntry>,
  reply: () => unknown = () => ({ _tag: 'Success', value: null }),
  {
    folder = { _tag: 'Serves', folder: DEFAULT_FOLDER },
    picked = null
  }: { readonly folder?: FolderAnswer; readonly picked?: string | null } = {}
) => {
  const watchers = new Set<(value: unknown) => void>()
  const call = vi.fn(async (_plugin: string, _tag: string, _payload: unknown) => reply())
  const pickDirectory = vi.fn(async (_startIn: string | null) => picked)
  Object.assign(window, {
    dia: {
      pickDirectory,
      plugins: {
        call,
        subscribe: (
          _plugin: string,
          tag: string,
          _payload: unknown,
          onValue: (v: unknown) => void,
          onEnd: (end: unknown) => void
        ) => {
          if (tag === 'FollowWorktreesFolder') {
            queueMicrotask(() => answerFolder(folder, onValue, onEnd))
            return () => {}
          }
          watchers.add(onValue)
          queueMicrotask(() => onValue(encodeList(list)))
          return () => watchers.delete(onValue)
        },
        onStatusChanged: () => () => {}
      }
    }
  })
  return {
    call,
    pickDirectory,
    push: (next: ReadonlyArray<LedgerEntry>) =>
      act(() => {
        for (const watcher of watchers) watcher(encodeList(next))
      })
  }
}

const renderPage = async () => {
  render(
    <Toaster>
      <WorktreesSettings
        ctx={ctx}
        worktreesAtom={makeWorktreesAtom(ctx)}
        folderAtom={makeWorktreesFolderAtom(ctx)}
      />
    </Toaster>
  )
  await screen.findByRole('list')
}

const rowOf = (branch: string) => screen.getByText(branch).closest('li')

const trigger = (branch: string) => screen.queryByRole('button', { name: `More actions ${branch}` })

const openActions = async (branch: string) => {
  const button = trigger(branch)
  if (button === null) throw new Error(`No actions for ${branch}`)
  fireEvent.click(button)
  return screen.findAllByRole('menuitem')
}

const actionsOf = async (branch: string) => {
  if (trigger(branch) === null) return []
  const items = (await openActions(branch)).map((item) => item.textContent)
  await waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).toBeTruthy())
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await waitFor(() => expect(screen.queryAllByRole('menuitem')).toEqual([]))
  return items
}

const deleteFiles = (branch: string) => {
  const row = rowOf(branch)
  if (row === null) throw new Error(`No row for ${branch}`)
  fireEvent.click(within(row).getByRole('button', { name: 'Delete files' }))
}

const choose = async (branch: string, action: string) => {
  const items = await openActions(branch)
  const item = items.find((candidate) => candidate.textContent === action)
  if (item === undefined) throw new Error(`No ${action} for ${branch}`)
  fireEvent.click(item)
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
  vi.restoreAllMocks()
})

const onWindows = () => vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')

describe('Worktrees settings page', () => {
  it('lists each worktree with its label and state', async () => {
    installHost([
      entry('live', 'Tab: dia', Active.make({})),
      entry('dirty', 'Issue: Fix login', NeedsDecision.make({ changedFiles: 1 }))
    ])

    await renderPage()

    expect(rowOf('dia/live')?.textContent).toBe('dia/liveTab: diaIn use')
    expect(rowOf('dia/dirty')?.textContent).toBe(
      'dia/dirtyIssue: Fix loginNeeds decision1 changed fileMore actions'
    )
  })

  it('shows a Leftover worktree with the reason its files stayed on disk', async () => {
    installHost([entry('held', 'Tab: dia', Leftover.make({ reason: LOCKED }))])

    await renderPage()

    expect(rowOf('dia/held')?.textContent).toBe(`dia/heldTab: diaFiles left${LOCKED}Delete files`)
  })

  it('offers Keep and Discard for NeedsDecision, only Discard for Kept, and no action menu otherwise', async () => {
    installHost([
      entry('a', 'l', NeedsDecision.make({ changedFiles: 2 })),
      entry('b', 'l', Kept.make({ changedFiles: 2 })),
      entry('c', 'l', Active.make({})),
      entry('d', 'l', Removed.make({})),
      entry('e', 'l', Leftover.make({ reason: LOCKED }))
    ])

    await renderPage()

    const offered = []
    for (const branch of ['dia/a', 'dia/b', 'dia/c', 'dia/d', 'dia/e'])
      offered.push(await actionsOf(branch))

    const deleteButtons = ['dia/a', 'dia/b', 'dia/e'].map(
      (branch) =>
        within(rowOf(branch) as HTMLElement).queryByRole('button', { name: 'Delete files' }) !==
        null
    )
    expect([offered, deleteButtons]).toEqual([
      [['Keep', 'Remove'], ['Remove'], [], [], []],
      [false, false, true]
    ])
  })

  it('sends DiscardWorktree with the worktree path', async () => {
    const host = installHost([entry('a', 'l', Kept.make({ changedFiles: 2 }))])
    await renderPage()

    await choose('dia/a', 'Remove')

    await waitFor(() =>
      expect(host.call.mock.calls).toEqual([['worktrees', 'DiscardWorktree', { path: '/trees/a' }]])
    )
  })

  it('sends DeleteLeftover with the worktree path', async () => {
    const host = installHost([entry('a', 'l', Leftover.make({ reason: LOCKED }))])
    await renderPage()

    deleteFiles('dia/a')

    await waitFor(() =>
      expect(host.call.mock.calls).toEqual([['worktrees', 'DeleteLeftover', { path: '/trees/a' }]])
    )
  })

  it('shows a toast with the reason when the files could not be deleted', async () => {
    installHost([entry('a', 'l', Leftover.make({ reason: LOCKED }))], () => ({
      _tag: 'Failure',
      error: {
        _tag: 'PluginCallFailed',
        error: encodeNotDeleted(
          new LeftoverNotDeleted({ path: '/trees/a', reason: 'EPERM: still held' })
        )
      }
    }))
    await renderPage()

    deleteFiles('dia/a')

    expect(await screen.findByText('Could not delete the files of dia/a')).toBeTruthy()
    expect(screen.getByText('EPERM: still held')).toBeTruthy()
  })

  it('opens the programs popover instead of a toast when Windows rejected the delete', async () => {
    onWindows()
    const host = installHost([entry('a', 'l', Leftover.make({ reason: LOCKED }))], () => ({
      _tag: 'Failure',
      error: {
        _tag: 'PluginCallFailed',
        error: encodeNotDeleted(
          new LeftoverNotDeleted({ path: '/trees/a', reason: 'EPERM: still held' })
        )
      }
    }))
    await renderPage()

    deleteFiles('dia/a')

    expect(
      (await screen.findByRole('heading', { name: 'Programs using dia/a' })).closest('li')
    ).toBeNull()
    expect(screen.queryByText('Could not delete the files of dia/a')).toBeNull()
    await waitFor(() =>
      expect(host.call.mock.calls.map(([, tag]) => tag)).toEqual([
        'DeleteLeftover',
        'FindLockHolders'
      ])
    )
  })

  it('shows the toast, not the programs popover, when dia refused the delete on Windows', async () => {
    onWindows()
    installHost([entry('a', 'l', Leftover.make({ reason: LOCKED }))], () => ({
      _tag: 'Failure',
      error: {
        _tag: 'PluginCallFailed',
        error: encodeRefused(
          new LeftoverDeletionRefused({ path: '/trees/a', reason: 'git still lists this worktree' })
        )
      }
    }))
    await renderPage()

    deleteFiles('dia/a')

    expect(await screen.findByText('Could not delete the files of dia/a')).toBeTruthy()
    expect([
      screen.getByText('git still lists this worktree').textContent,
      screen.queryByRole('heading', { name: 'Programs using dia/a' })
    ]).toEqual(['git still lists this worktree', null])
  })

  it('names the Keep action in the toast when keeping fails', async () => {
    installHost([entry('a', 'l', NeedsDecision.make({ changedFiles: 2 }))], () => ({
      _tag: 'Failure',
      error: { _tag: 'PluginNotServing', plugin: 'worktrees' }
    }))
    await renderPage()

    await choose('dia/a', 'Keep')

    expect(await screen.findByText('Could not keep dia/a')).toBeTruthy()
  })

  it('sends KeepWorktree with the worktree path', async () => {
    const host = installHost([entry('a', 'l', NeedsDecision.make({ changedFiles: 2 }))])
    await renderPage()

    await choose('dia/a', 'Keep')

    await waitFor(() =>
      expect(host.call.mock.calls).toEqual([['worktrees', 'KeepWorktree', { path: '/trees/a' }]])
    )
  })

  it('shows a toast naming the current state when the worktree changed, and follows the stream', async () => {
    const host = installHost([entry('a', 'l', NeedsDecision.make({ changedFiles: 2 }))], () => ({
      _tag: 'Failure',
      error: {
        _tag: 'PluginCallFailed',
        error: encodeChanged(new LedgerStateChanged({ path: '/trees/a', state: Active.make({}) }))
      }
    }))
    await renderPage()

    await choose('dia/a', 'Remove')
    await host.push([entry('a', 'l', Active.make({}))])

    expect(await screen.findByText('dia/a is now in use')).toBeTruthy()
    await waitFor(() => expect(trigger('dia/a')).toBeNull())
  })
})

const ONE_WORKTREE = [entry('a', 'l', Active.make({}))]

describe('Worktree folder section', () => {
  const chooseButton = () => screen.queryByRole('button', { name: 'Choose…' })
  const resetButton = () => screen.getByRole('button', { name: 'Use default' })

  it('shows the folder in use, with Use default disabled while no folder is chosen', async () => {
    installHost(ONE_WORKTREE)
    await renderPage()

    expect(await screen.findByText(DEFAULT_FOLDER.path)).toBeTruthy()
    expect(resetButton().hasAttribute('disabled')).toBe(true)
  })

  it('opens the picker at the folder in use and saves the folder picked', async () => {
    const host = installHost(ONE_WORKTREE, undefined, { picked: 'F:\\Dev\\.worktrees\\dia' })
    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Choose…' }))

    await waitFor(() =>
      expect(host.call.mock.calls).toEqual([
        ['worktrees', 'SetWorktreesFolder', { folder: 'F:\\Dev\\.worktrees\\dia' }]
      ])
    )
    expect(host.pickDirectory.mock.calls).toEqual([[DEFAULT_FOLDER.path]])
  })

  it('saves nothing when the picker is cancelled', async () => {
    const host = installHost(ONE_WORKTREE, undefined, { picked: null })
    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Choose…' }))

    await waitFor(() => expect(host.pickDirectory).toHaveBeenCalledOnce())
    expect(host.call).not.toHaveBeenCalled()
  })

  it('goes back to the default folder with Use default', async () => {
    const host = installHost(ONE_WORKTREE, undefined, {
      folder: { _tag: 'Serves', folder: { path: 'F:\\Dev\\.worktrees\\dia', chosen: true } }
    })
    await renderPage()
    await screen.findByText('F:\\Dev\\.worktrees\\dia')

    fireEvent.click(resetButton())

    await waitFor(() =>
      expect(host.call.mock.calls).toEqual([['worktrees', 'SetWorktreesFolder', { folder: null }]])
    )
  })

  it('shows an error toast when the folder cannot be saved', async () => {
    installHost(
      ONE_WORKTREE,
      () => ({
        _tag: 'Failure',
        error: {
          _tag: 'PluginNotServing',
          plugin: 'worktrees',
          tag: 'SetWorktreesFolder',
          message: 'gone'
        }
      }),
      { picked: 'F:\\Dev\\.worktrees\\dia' }
    )
    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Choose…' }))

    expect(await screen.findByText('Could not change the worktree folder')).toBeTruthy()
  })

  it('asks for a local folder and saves nothing when a network share is picked', async () => {
    const host = installHost(ONE_WORKTREE, undefined, { picked: '\\\\nas\\dev\\worktrees' })
    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Choose…' }))

    expect(
      await screen.findByText(
        'dia cannot create worktrees in a network folder. Choose a folder on a local drive.'
      )
    ).toBeTruthy()
    expect(host.call).not.toHaveBeenCalled()
  })

  it('shows a placeholder and no buttons before the folder arrives', async () => {
    installHost(ONE_WORKTREE, undefined, { folder: { _tag: 'Pending' } })
    await renderPage()

    expect(
      document.querySelector('[aria-labelledby="worktree-folder-heading"] [aria-busy="true"]')
    ).not.toBeNull()
    expect(chooseButton()).toBeNull()
  })

  it('says the host entry is not loaded and offers no buttons when it is not serving', async () => {
    installHost(ONE_WORKTREE, undefined, { folder: { _tag: 'NotServing' } })
    await renderPage()

    expect(await screen.findByText("The worktrees plugin's host entry is not loaded.")).toBeTruthy()
    expect(chooseButton()).toBeNull()
  })

  it('shows the error and no buttons when following the folder fails', async () => {
    installHost(ONE_WORKTREE, undefined, { folder: { _tag: 'Fails' } })
    await renderPage()

    await waitFor(() =>
      expect(
        document.querySelector('[aria-labelledby="worktree-folder-heading"] .text-destructive')
      ).not.toBeNull()
    )
    expect(chooseButton()).toBeNull()
  })
})
