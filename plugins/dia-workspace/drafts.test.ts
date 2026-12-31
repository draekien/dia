// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

const DRAFT_ID = '00000000-0000-4000-8000-0000000000d1'

const savedDraft = (fields: Record<string, unknown>) => ({
  draftId: DRAFT_ID,
  target: null,
  text: 'Fix the login',
  thinkingLevel: null,
  permissionMode: null,
  worktree: null,
  sentAs: null,
  ...fields
})

afterEach(() => localStorage.clear())

const readDrafts = async () => {
  vi.resetModules()
  const { makeDraftAtoms } = await import('./draft-atoms')
  const { atomRegistry } = await import('@dia/renderer-plugin')
  return atomRegistry.get(makeDraftAtoms().drafts)
}

describe('saved drafts', () => {
  it('reads a draft saved with a model as a draft with no selection', async () => {
    localStorage.setItem('dia.drafts', JSON.stringify([savedDraft({ model: 'claude-sonnet-5-5' })]))

    const [draft] = await readDrafts()

    expect(draft?.selection).toBeNull()
  })

  it('keeps the selection of a draft saved with one', async () => {
    const selection = { backend: 'other-adapter', model: 'alpha' }
    localStorage.setItem('dia.drafts', JSON.stringify([savedDraft({ selection })]))

    const [draft] = await readDrafts()

    expect(draft?.selection).toEqual(selection)
  })

  it('reads a draft saved with a worktree choice as following the default workspace', async () => {
    localStorage.setItem(
      'dia.drafts',
      JSON.stringify([savedDraft({ worktree: { base: 'origin/feat/x' } })])
    )

    const [draft] = await readDrafts()

    expect(draft?.workspace).toEqual({ _tag: 'DefaultWorkspace' })
  })

  it('keeps the workspace a draft was saved with', async () => {
    const workspace = { _tag: 'ChosenWorkspace', worktree: { base: 'origin/feat/x' } }
    localStorage.setItem('dia.drafts', JSON.stringify([savedDraft({ workspace })]))

    const [draft] = await readDrafts()

    expect(draft?.workspace).toEqual(workspace)
  })

  it('reads the last thread target saved before this load', async () => {
    const target = { _tag: 'PluginThreadTarget', plugin: 'sample-plugin', id: 'assistant' }
    localStorage.setItem('dia.drafts.lastTarget', JSON.stringify(target))
    vi.resetModules()
    const { makeDraftAtoms } = await import('./draft-atoms')
    const { atomRegistry } = await import('@dia/renderer-plugin')

    expect(atomRegistry.get(makeDraftAtoms().lastTarget)).toEqual(target)
  })
})
