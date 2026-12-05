import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerProject } from './actions'

const stubDia = (projectsFolder: string | null, chosen: string | null) => {
  const pickDirectory = vi.fn(async (_startIn?: string | null) => chosen)
  const register = vi.fn(async () => null)
  vi.stubGlobal('window', {
    dia: {
      getProjectsFolder: async () => projectsFolder,
      pickDirectory,
      registerProject: register
    }
  })
  return { pickDirectory, register }
}

afterEach(() => {
  vi.unstubAllGlobals()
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
    window.dia.getProjectsFolder = () => Promise.reject(new Error('Host unavailable'))

    await registerProject()

    expect(pickDirectory).toHaveBeenCalledWith(null)
  })

  it('registers nothing when the user cancels the picker', async () => {
    const { register } = stubDia('F:/Dev', null)

    const result = await registerProject()

    expect(result).toBeUndefined()
    expect(register).not.toHaveBeenCalled()
  })
})
