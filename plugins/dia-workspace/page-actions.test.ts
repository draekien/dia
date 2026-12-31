// @vitest-environment jsdom
// @effect-diagnostics newPromise:off globalTimers:off -- the test waits on the Promise-based window.dia bridge.
import { atomRegistry } from '@dia/renderer-plugin'
import { Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubHost } from './host.fake'
import { createWorkspaceUi } from './ui.fake'

const DRAFT = '00000000-0000-4000-8000-0000000000d1'
const PANE_A = '00000000-0000-4000-8000-00000000000a'

let host: ReturnType<typeof stubHost>
let atoms: ReturnType<typeof createWorkspaceUi>['atoms']
let actions: ReturnType<typeof createWorkspaceUi>['ui']['actions']

const openPageId = () =>
  Option.map(atomRegistry.get(atoms.openPage), (open) => open.key.id).pipe(Option.getOrNull)

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  host = stubHost()
  const created = createWorkspaceUi()
  atoms = created.atoms
  actions = created.ui.actions
})

afterEach(() => {
  atomRegistry.reset()
})

describe('openPage', () => {
  it('keeps the tab the new-thread page opened over, and closes that page', () => {
    atomRegistry.set(atoms.newThreadForm, Option.some({ draftId: DRAFT, shownBefore: PANE_A }))

    actions.openPage({ plugin: 'example', id: 'greeting' })

    expect(atomRegistry.get(atoms.openPage)).toEqual(
      Option.some({ key: { plugin: 'example', id: 'greeting' }, shownBefore: PANE_A })
    )
    expect(atomRegistry.get(atoms.newThreadForm)).toEqual(Option.none())
  })

  it('tells the Host that no tab is visible behind the page', async () => {
    atomRegistry.set(atoms.newThreadForm, Option.some({ draftId: DRAFT, shownBefore: PANE_A }))

    actions.openPage({ plugin: 'example', id: 'greeting' })

    await vi.waitFor(() => expect(host.selected()).toEqual([null]))
  })

  it('keeps the tab an earlier open page hid', () => {
    atomRegistry.set(
      atoms.openPage,
      Option.some({ key: { plugin: 'org', id: 'roster' }, shownBefore: PANE_A })
    )

    actions.openPage({ plugin: 'example', id: 'greeting' })

    expect(Option.map(atomRegistry.get(atoms.openPage), (open) => open.shownBefore)).toEqual(
      Option.some(PANE_A)
    )
  })
})

describe('openDraft over an open page', () => {
  it('returns to the tab the page hid when the draft is discarded', async () => {
    atomRegistry.set(
      atoms.openPage,
      Option.some({ key: { plugin: 'example', id: 'greeting' }, shownBefore: PANE_A })
    )

    actions.openDraft(DRAFT)
    actions.discardDraft(DRAFT)

    await vi.waitFor(() => expect(host.selected().at(-1)).toBe(PANE_A))
  })
})

describe('closePage', () => {
  it('closes the open page it names and shows the tab the page hid', async () => {
    atomRegistry.set(
      atoms.openPage,
      Option.some({ key: { plugin: 'example', id: 'greeting' }, shownBefore: PANE_A })
    )

    actions.closePage({ plugin: 'example', id: 'greeting' })

    expect(openPageId()).toBeNull()
    await vi.waitFor(() => expect(host.selected()).toEqual([PANE_A]))
  })

  it('leaves another open page open', async () => {
    atomRegistry.set(
      atoms.openPage,
      Option.some({ key: { plugin: 'example', id: 'greeting' }, shownBefore: PANE_A })
    )

    actions.closePage({ plugin: 'org', id: 'greeting' })

    expect(openPageId()).toBe('greeting')
    await new Promise((resolve) => setTimeout(resolve))
    expect(host.selected()).toEqual([])
  })

  it('selects no tab when the page opened while no tab was visible', async () => {
    atomRegistry.set(
      atoms.openPage,
      Option.some({ key: { plugin: 'example', id: 'greeting' }, shownBefore: null })
    )

    actions.closePage({ plugin: 'example', id: 'greeting' })

    expect(openPageId()).toBeNull()
    await new Promise((resolve) => setTimeout(resolve))
    expect(host.selected()).toEqual([])
  })
})

describe('resumeParkedAgent', () => {
  it('asks the runs plugin to resume the run of that agent', async () => {
    actions.resumeParkedAgent(PANE_A)

    await vi.waitFor(() =>
      expect(host.callWhenServed.mock.calls).toEqual([
        ['dia-runs', 'ResumeParkedRun', { runId: PANE_A }]
      ])
    )
  })
})
