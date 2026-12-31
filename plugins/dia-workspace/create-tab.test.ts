// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkspaceUi } from './ui.fake'
import { type CreateTabRequest, ProjectId } from './workspace'

const PANE = '00000000-0000-4000-8000-00000000000a'

const request: CreateTabRequest = {
  projectId: ProjectId.make('00000000-0000-4000-8000-000000000001'),
  paneId: PANE,
  name: null,
  model: 'sonnet',
  backend: 'dia-claude-code',
  thinkingLevel: 'high',
  permissionMode: 'default',
  worktree: null,
  firstMessage: { text: 'hi', attachments: [] }
}

const failuresOfCreateTab = (callWhenServed: () => Promise<unknown>) => {
  Object.assign(window, { dia: { plugins: { callWhenServed } } })
  const { actions } = createWorkspaceUi().ui
  const listener = vi.fn()
  actions.onCreateTabFailed(listener)
  actions.createTab(request)
  return listener
}

afterEach(() => {
  Reflect.deleteProperty(window, 'dia')
})

describe('createTab', () => {
  it('reports the reason the Host gives for refusing the tab', async () => {
    const listener = failuresOfCreateTab(async () => ({
      _tag: 'Failure',
      error: {
        _tag: 'PluginCallFailed',
        error: { _tag: 'CreateTabFailed', paneId: PANE, reason: 'no such project' }
      }
    }))

    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1))
    expect(listener.mock.calls[0][0]).toMatchObject({ paneId: PANE, reason: 'no such project' })
  })

  it.each([
    [
      'the workspace plugin never serves the call',
      async () => ({
        _tag: 'Failure',
        error: {
          _tag: 'PluginNotServing',
          plugin: 'dia-workspace',
          tag: 'CreateTab',
          message: 'not serving'
        }
      })
    ],
    ['the call is rejected', () => Promise.reject(new Error('Host unavailable'))]
  ])('reports a failure for the tab when %s', async (_when, callWhenServed) => {
    const listener = failuresOfCreateTab(callWhenServed)

    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1))
    expect(listener).toHaveBeenCalledWith({ paneId: PANE, reason: expect.stringMatching(/\S/) })
  })
})
