// @vitest-environment jsdom
import { DirectoryNotFoundError } from '@shared/domain/project'
import { Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROJECT_REGISTERED_EVENT } from './ui'
import { createWorkspaceUi } from './ui.fake'

const refusal = Schema.encodeSync(DirectoryNotFoundError)(
  new DirectoryNotFoundError({ directory: 'F:/Dev/dia' })
)

const registerProject = () => createWorkspaceUi().ui.actions.registerProject()

const stubDia = (
  projectsFolder: string | null,
  chosen: string | null,
  refused: typeof refusal | null = null
) => {
  const pickDirectory = vi.fn(async (_startIn?: string | null) => chosen)
  const register = vi.fn((_projectId: string, _directory: string) => {})
  const callWhenServed = async (_plugin: string, tag: string, payload: unknown) => {
    if (tag === 'GetProjectsFolder') return { _tag: 'Success', value: projectsFolder }
    const { projectId, directory } = payload as { projectId: string; directory: string }
    register(projectId, directory)
    return refused === null
      ? { _tag: 'Success', value: null }
      : { _tag: 'Failure', error: { _tag: 'PluginCallFailed', error: refused } }
  }
  const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
  Object.assign(window, {
    dia: {
      pickDirectory,
      plugins: { callWhenServed }
    }
  })
  return { pickDirectory, register, dispatchEvent }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('registerProject', () => {
  it('opens the picker with no start folder when no projects folder is set', async () => {
    const { pickDirectory } = stubDia(null, null)

    await registerProject()

    expect(pickDirectory).toHaveBeenCalledWith(null)
  })

  it('opens the picker in the projects folder when one is set', async () => {
    const { pickDirectory } = stubDia('F:/Dev', null)

    await registerProject()

    expect(pickDirectory).toHaveBeenCalledWith('F:/Dev')
  })

  it('registers the directory the user picked', async () => {
    const { register } = stubDia('F:/Dev', 'F:/Dev/dia')

    await registerProject()

    expect(register).toHaveBeenCalledWith(expect.any(String), 'F:/Dev/dia')
  })

  it('opens the picker with no start folder when the projects folder cannot be read', async () => {
    const { pickDirectory } = stubDia(null, null)
    window.dia.plugins.callWhenServed = () => Promise.reject(new Error('Host unavailable'))

    await registerProject()

    expect(pickDirectory).toHaveBeenCalledWith(null)
  })

  it('registers nothing when the user cancels the picker', async () => {
    const { register } = stubDia('F:/Dev', null)

    const result = await registerProject()

    expect(result).toBeUndefined()
    expect(register).not.toHaveBeenCalled()
  })

  it('announces the registered project with its id and directory', async () => {
    const { register, dispatchEvent } = stubDia('F:/Dev', 'F:/Dev/dia')

    await registerProject()

    const [event] = dispatchEvent.mock.calls[0]
    expect(event).toBeInstanceOf(CustomEvent)
    expect(event.type).toBe(PROJECT_REGISTERED_EVENT)
    expect(event instanceof CustomEvent && event.detail).toEqual({
      projectId: register.mock.calls[0][0],
      directory: 'F:/Dev/dia'
    })
  })

  it('announces nothing when the Host refuses the directory', async () => {
    const { dispatchEvent } = stubDia('F:/Dev', 'F:/Dev/dia', refusal)

    await registerProject()

    expect(dispatchEvent).not.toHaveBeenCalled()
  })
})
