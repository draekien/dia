// @vitest-environment jsdom
import { Toaster } from '@dia/renderer-plugin'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Duration, Effect, Fiber, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Active, Kept, LedgerEntry, type LedgerState, Leftover, Removed } from './calls'
import { claimLeftover, newLeftovers, releaseLeftover, toastNewLeftovers } from './leftover-toasts'

const LOCKED = 'EBUSY: resource busy or locked, rmdir'

const entry = (name: string, state: LedgerState): LedgerEntry => ({
  info: { path: `/trees/${name}`, branch: `dia/${name}`, sourceRepo: '/repo' },
  owner: { paneId: 'p', label: `Tab: ${name}` },
  state,
  updatedAt: 0
})

const branches = (entries: ReadonlyArray<LedgerEntry>) => entries.map((e) => e.info.branch)

describe('newLeftovers', () => {
  it('returns nothing for the first list, even when it holds Leftover rows', () => {
    expect(newLeftovers(undefined, [entry('a', Leftover.make({ reason: LOCKED }))])).toEqual([])
  })

  it('returns a row that turned Leftover from another state', () => {
    const before = [entry('a', Active.make({})), entry('b', Active.make({}))]
    const after = [entry('a', Leftover.make({ reason: LOCKED })), entry('b', Removed.make({}))]

    expect(branches(newLeftovers(before, after))).toEqual(['dia/a'])
  })

  it('returns a row that first appears as Leftover', () => {
    expect(branches(newLeftovers([], [entry('a', Leftover.make({ reason: LOCKED }))]))).toEqual([
      'dia/a'
    ])
  })

  it('skips a row that was already Leftover, even when its reason changed', () => {
    const before = [entry('a', Leftover.make({ reason: LOCKED }))]
    const after = [entry('a', Leftover.make({ reason: 'EPERM: operation not permitted' }))]

    expect(newLeftovers(before, after)).toEqual([])
  })

  it('returns a row that left Leftover and came back to it', () => {
    const kept = [entry('a', Kept.make({ changedFiles: 1 }))]

    expect(branches(newLeftovers(kept, [entry('a', Leftover.make({ reason: LOCKED }))]))).toEqual([
      'dia/a'
    ])
  })
})

const encodeList = Schema.encodeSync(Schema.toCodecJson(Schema.Array(LedgerEntry)))

const installHost = (first: ReadonlyArray<LedgerEntry>) => {
  const watchers = new Set<(value: unknown) => void>()
  Object.assign(window, {
    dia: {
      plugins: {
        call: async () => ({ _tag: 'Success', value: null }),
        subscribe: (_p: string, _t: string, _payload: unknown, onValue: (v: unknown) => void) => {
          watchers.add(onValue)
          queueMicrotask(() => onValue(encodeList(first)))
          return () => watchers.delete(onValue)
        },
        onStatusChanged: () => () => {}
      }
    }
  })
  return {
    subscribed: () => watchers.size > 0,
    push: (next: ReadonlyArray<LedgerEntry>) =>
      act(() => {
        for (const watcher of watchers) watcher(encodeList(next))
      })
  }
}

let follower: Fiber.Fiber<never> | undefined

const follow = () => {
  render(<Toaster>{null}</Toaster>)
  follower = Effect.runFork(
    Effect.scoped(Effect.andThen(toastNewLeftovers({ name: 'worktrees' }), Effect.never))
  )
}

afterEach(async () => {
  vi.useRealTimers()
  if (follower !== undefined) await Effect.runPromise(Fiber.interrupt(follower))
  follower = undefined
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('toastNewLeftovers', () => {
  it('toasts a worktree whose folder stays on disk, naming its branch and owner', async () => {
    const host = installHost([entry('a', Active.make({}))])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))

    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])

    expect(await screen.findByText('Worktree folder still on disk')).toBeTruthy()
    expect(screen.getByText('dia/a').parentElement?.textContent).toBe('dia/a (Tab: a)')
  })

  it('keeps the toast until it is dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])
    await screen.findByText('Worktree folder still on disk')

    await act(() => vi.advanceTimersByTimeAsync(Duration.toMillis(Duration.minutes(1))))

    expect(screen.queryByText('Worktree folder still on disk')).not.toBeNull()
  })

  it('closes the toast once the worktree is no longer Leftover', async () => {
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])
    await screen.findByText('Worktree folder still on disk')

    await host.push([entry('a', Removed.make({}))])

    await waitFor(() => expect(screen.queryByText('Worktree folder still on disk')).toBeNull())
  })

  it('does not toast the Leftover rows already in the first list', async () => {
    const host = installHost([entry('a', Leftover.make({ reason: LOCKED }))])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))

    await host.push([entry('a', Leftover.make({ reason: LOCKED })), entry('b', Active.make({}))])

    expect(screen.queryByText('Worktree folder still on disk')).toBeNull()
  })

  it('does not toast a worktree another report has claimed', async () => {
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    claimLeftover('/trees/a')

    await host.push([
      entry('a', Leftover.make({ reason: LOCKED })),
      entry('b', Leftover.make({ reason: LOCKED }))
    ])

    await screen.findByText('dia/b')
    expect(screen.queryByText('dia/a')).toBeNull()
    releaseLeftover('/trees/a')
  })

  it('shows the toast held back by a claim when the claim is released', async () => {
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    claimLeftover('/trees/a')
    await host.push([
      entry('a', Leftover.make({ reason: LOCKED })),
      entry('b', Leftover.make({ reason: LOCKED }))
    ])
    await screen.findByText('dia/b')
    const whileClaimed = screen.queryByText('dia/a')

    act(() => releaseLeftover('/trees/a'))

    expect([whileClaimed, (await screen.findByText('dia/a')) !== null]).toEqual([null, true])
  })

  it('toasts a claimed worktree again once it has left Leftover', async () => {
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    claimLeftover('/trees/a')
    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])
    await host.push([entry('a', Removed.make({}))])

    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])

    expect(await screen.findByText('dia/a')).toBeTruthy()
  })

  it('opens the Worktrees settings page from the toast', async () => {
    const opened: Array<unknown> = []
    const listener = (event: Event) => opened.push((event as CustomEvent).detail)
    window.addEventListener('dia:open-settings', listener)
    const host = installHost([])
    follow()
    await waitFor(() => expect(host.subscribed()).toBe(true))
    await host.push([entry('a', Leftover.make({ reason: LOCKED }))])

    fireEvent.click(await screen.findByRole('button', { name: 'Open Worktrees settings' }))

    window.removeEventListener('dia:open-settings', listener)
    expect(opened).toEqual([{ plugin: 'dia-worktrees', id: 'worktrees' }])
  })
})
