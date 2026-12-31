// @vitest-environment jsdom

import type { PaneId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, render, screen } from '@testing-library/react'
import { Effect, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeArchiveCheck } from './archive-check'
import {
  Active,
  LedgerEntry,
  type LedgerState,
  LedgerStateChanged,
  Leftover,
  LeftoverNotDeleted,
  Removed
} from './calls'

const ctx = { name: 'dia-worktrees' }
const PATH = '/trees/one'
const THREAD = { paneId: 'p' as PaneId, worktreePath: PATH }
const LOCKED = 'EBUSY: resource busy or locked'

const entry = (state: LedgerState): LedgerEntry => ({
  info: { path: PATH, branch: 'dia/one', sourceRepo: '/repo' },
  owner: { paneId: 'p', label: 'Tab: one' },
  state,
  updatedAt: 0
})

const encodeList = Schema.encodeSync(Schema.toCodecJson(Schema.Array(LedgerEntry)))
const encodeChanged = Schema.encodeSync(Schema.toCodecJson(LedgerStateChanged))
const encodeNotDeleted = Schema.encodeSync(Schema.toCodecJson(LeftoverNotDeleted))

const installHost = (rows: ReadonlyArray<LedgerEntry>, reply: unknown = undefined) => {
  const call = vi.fn(async () => reply ?? { _tag: 'Success', value: null })
  Object.assign(window, {
    dia: {
      plugins: {
        call,
        subscribe: (_p: string, _t: string, _payload: unknown, onValue: (v: unknown) => void) => {
          queueMicrotask(() => onValue(encodeList(rows)))
          return () => {}
        },
        onStatusChanged: () => () => {}
      }
    }
  })
  return call
}

const failure = (error: unknown) => ({
  _tag: 'Failure',
  error: { _tag: 'PluginCallFailed', error }
})

const check = (archived: boolean) =>
  Effect.runPromise(
    Effect.flatMap(makeArchiveCheck(ctx).watch(THREAD), (settle) => settle(archived))
  )

const found = async () => Option.getOrThrow(await check(true))

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'dia')
})

describe('makeArchiveCheck', () => {
  it('reports a Leftover row at the thread worktree, with its reason', async () => {
    installHost([entry(Leftover.make({ reason: LOCKED }))])
    const leftover = await found()

    render(
      <div>
        {leftover.renderDetails({
          retrying: false,
          onCleared: () => {},
          onArmedChange: () => {}
        })}
      </div>
    )

    expect([screen.queryByText(PATH) !== null, screen.queryByText(LOCKED) !== null]).toEqual([
      true,
      true
    ])
  })

  it('reports nothing when the row is not Leftover', async () => {
    installHost([entry(Removed.make({}))])

    expect(Option.isNone(await check(true))).toBe(true)
  })

  it('reports nothing when the archive failed', async () => {
    installHost([entry(Leftover.make({ reason: LOCKED }))])

    expect(Option.isNone(await check(false))).toBe(true)
  })

  it('is gone after a retry that deletes the folder', async () => {
    const call = installHost([entry(Leftover.make({ reason: LOCKED }))])
    const leftover = await found()

    const next = await Effect.runPromise(leftover.retry)

    expect([Option.isNone(next), call.mock.calls.length]).toEqual([true, 1])
  })

  it('is gone when the row left Leftover before the retry', async () => {
    installHost(
      [entry(Leftover.make({ reason: LOCKED }))],
      failure(encodeChanged(new LedgerStateChanged({ path: PATH, state: Active.make({}) })))
    )
    const leftover = await found()

    expect(Option.isNone(await Effect.runPromise(leftover.retry))).toBe(true)
  })

  it('gives a new leftover when the delete call dies', async () => {
    const call = installHost([entry(Leftover.make({ reason: LOCKED }))])
    call.mockRejectedValue(new Error('bridge closed'))
    const leftover = await found()

    const next = await Effect.runPromise(leftover.retry)

    expect(Option.isSome(next)).toBe(true)
  })

  it('gives a new leftover when the delete fails again', async () => {
    installHost(
      [entry(Leftover.make({ reason: LOCKED }))],
      failure(encodeNotDeleted(new LeftoverNotDeleted({ path: PATH, reason: 'EPERM' })))
    )
    const leftover = await found()

    const next = Option.getOrThrow(await Effect.runPromise(leftover.retry))
    render(
      <div>
        {next.renderDetails({ retrying: false, onCleared: () => {}, onArmedChange: () => {} })}
      </div>
    )

    expect(screen.queryByText('EPERM')).not.toBeNull()
  })
})
