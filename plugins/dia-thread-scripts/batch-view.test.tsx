// @vitest-environment jsdom

import type { Workspace } from '@dia-plugin/dia-workspace/workspace'
import { AgentName, ProjectId } from '@dia-plugin/dia-workspace/workspace'
import { cleanup, render, screen } from '@testing-library/react'
import { Option, Stream } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScriptBatchItem } from './batch-view'
import {
  type BatchHold,
  HoldingAfterFailure,
  HoldingForSetup,
  NotHolding,
  ScriptBatchView,
  ScriptFailed,
  ScriptId,
  ScriptRunning,
  type ScriptRunState,
  ScriptSkipped
} from './calls'

const PANE = '00000000-0000-4000-8000-000000000101'

const state = vi.hoisted(() => ({
  views: new Map<string, unknown>()
}))

vi.mock('@dia/renderer-plugin', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dia/renderer-plugin')>()
  const { useServiceAtom: readServiceAtom } = original
  return {
    ...original,
    useServiceAtom: (
      key: { readonly name: string },
      select: (ui: unknown) => unknown,
      fallback: never
    ) =>
      key.name === 'workspaceUi'
        ? select({ workspace: openWorkspace })
        : readServiceAtom(key as never, select as never, fallback),
    followHost: (_plugin: string, _rpc: unknown, payload: { readonly batchId: string }) =>
      Stream.make(Option.fromUndefinedOr(state.views.get(payload.batchId)))
  }
})

const openWorkspace: Workspace = {
  projects: [
    {
      project: {
        projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
        directory: '/repo',
        directoryKey: '/repo',
        displayName: 'repo',
        isGitRepo: true
      },
      tabs: [
        {
          name: AgentName.make('quiet-heron'),
          config: {
            paneId: PANE,
            cwd: '/worktrees/quiet-heron',
            model: 'm',
            backend: 'dia-claude-code',
            thinkingLevel: 'adaptive',
            permissionMode: 'default'
          },
          archived: false
        }
      ]
    }
  ],
  visibleTab: PANE
}

const run = (id: number, name: string, scriptState: ScriptRunState) => ({
  scriptId: ScriptId.make(`10000000-0000-4000-8000-00000000000${id}`),
  name,
  command: `${name.toLowerCase()}-command`,
  state: scriptState
})

const showBatch = (
  batchId: string,
  scripts: ScriptBatchView['batch']['scripts'],
  hold: BatchHold,
  canRetry = false
) => {
  state.views.set(
    batchId,
    ScriptBatchView.make({
      batch: { batchId, runId: PANE, phase: 'Setup', scripts },
      output: {},
      canRetry,
      hold
    })
  )
  render(<ScriptBatchItem paneId={PANE} itemId={batchId} />)
}

afterEach(() => {
  cleanup()
  state.views.clear()
})

describe('script batch card', () => {
  it('says queued messages send when setup finishes while a Continue failure leaves the plain hold', async () => {
    showBatch(
      'batch-setup-hold',
      [
        run(1, 'Install', ScriptFailed.make({ exitCode: 1 })),
        run(2, 'Seed', ScriptRunning.make({}))
      ],
      HoldingForSetup.make({})
    )

    await screen.findByText('Install')

    expect(screen.getByText('Queued messages send when setup finishes.')).toBeDefined()
    expect(screen.queryByText(/failed\. Queued messages wait/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Send anyway' })).toBeDefined()
  })

  it('names the script whose Stop failure holds the thread, not an earlier Continue failure', async () => {
    showBatch(
      'batch-failure-hold',
      [
        run(1, 'Install', ScriptFailed.make({ exitCode: 1 })),
        run(2, 'Seed', ScriptFailed.make({ exitCode: 2 })),
        run(3, 'Watch', ScriptSkipped.make({}))
      ],
      HoldingAfterFailure.make({ scriptName: 'Seed' }),
      true
    )

    await screen.findByText('Install')

    expect(
      screen.getByText('Seed failed. Queued messages wait until you retry or send them.')
    ).toBeDefined()
    expect(screen.getByRole('button', { name: 'Send anyway' })).toBeDefined()
  })

  it('shows no hold note and no Send anyway button for a batch that is not holding', async () => {
    showBatch(
      'batch-not-holding',
      [run(1, 'Install', ScriptFailed.make({ exitCode: 1 }))],
      NotHolding.make({}),
      true
    )

    await screen.findByText('Install')

    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
    expect(screen.queryByText(/Queued messages/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send anyway' })).toBeNull()
  })
})
