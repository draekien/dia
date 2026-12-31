// @vitest-environment jsdom

import type { ModelOption } from '@dia-plugin/dia-agent-adapters/models'
import {
  EMPTY_MODEL_PREFERENCES,
  type ModelPreferences
} from '@dia-plugin/dia-agent-adapters/models'
import { SettingsUiKey } from '@dia-plugin/dia-settings/ui'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { DateTime } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAgentAdaptersUi, provideAgentAdaptersUi } from '../dia-agent-adapters/ui.fake'
import { ModelPicker } from './model-picker'

const { CLAUDE, OTHER, models, world } = vi.hoisted(() => {
  const model = (value: string, displayName: string) => ({
    value,
    displayName,
    description: '',
    adaptiveThinking: true,
    effortLevels: [],
    autoMode: true,
    fastMode: false
  })
  const claude = 'dia-claude-code'
  const other = 'other-adapter'
  return {
    CLAUDE: claude,
    OTHER: other,
    models: {
      claude: [model('opus', 'Opus'), model('haiku', 'Haiku')] as const,
      other: [model('alpha', 'Alpha')] as const
    },
    world: { preferences: { adapters: {}, defaults: {} } as ModelPreferences.ModelPreferences }
  }
})

const ready = (offered: readonly [ModelOption, ...Array<ModelOption>]) =>
  ({
    _tag: 'Ready',
    models: offered,
    fetchedAt: DateTime.makeUnsafe(0),
    refreshing: false
  }) as const

const openSettings = vi.fn()

const open = () => fireEvent.click(screen.getByRole('combobox', { name: 'Model' }))

const groupLabelled = (label: string) =>
  screen.getByText(label).closest('[role="group"]') as HTMLElement

const optionNames = (group: HTMLElement) =>
  within(group)
    .getAllByRole('option')
    .map((option) => option.textContent)

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn()
  world.preferences = EMPTY_MODEL_PREFERENCES
  await provideAgentAdaptersUi(
    fakeAgentAdaptersUi({
      adapters: [
        { id: CLAUDE, label: 'Claude Code', textGeneration: true },
        { id: OTHER, label: 'Other Agent', textGeneration: true }
      ],
      catalogs: { [CLAUDE]: ready(models.claude), [OTHER]: ready(models.other) },
      preferences: () => world.preferences
    }),
    { 'dia-settings': (ctx) => ctx.provide(SettingsUiKey, { open: openSettings, close: () => {} }) }
  )
})

afterEach(cleanup)

describe('ModelPicker', () => {
  it('groups each adapter models under the adapter label', () => {
    render(<ModelPicker value={{ backend: CLAUDE, model: 'opus' }} onChange={() => {}} />)

    open()

    expect({
      claude: optionNames(groupLabelled('Claude Code')),
      other: optionNames(groupLabelled('Other Agent'))
    }).toEqual({ claude: ['Opus', 'Haiku'], other: ['Alpha'] })
  })

  it('lists favourites of an adapter first and leaves out its hidden models', () => {
    world.preferences = {
      adapters: { [CLAUDE]: { models: { haiku: 'favourite', opus: 'hidden' } } },
      defaults: {}
    }
    render(<ModelPicker value={{ backend: CLAUDE, model: 'haiku' }} onChange={() => {}} />)

    open()

    expect(optionNames(groupLabelled('Claude Code'))).toEqual(['Haiku'])
  })

  it('shows only the named adapter when `only` is set', () => {
    render(
      <ModelPicker only={OTHER} value={{ backend: OTHER, model: 'alpha' }} onChange={() => {}} />
    )

    open()

    expect(screen.queryByText('Claude Code')).toBeNull()
    expect(optionNames(groupLabelled('Other Agent'))).toEqual(['Alpha'])
  })

  it('opens the Claude Code model list from Manage models', () => {
    render(<ModelPicker value={{ backend: CLAUDE, model: 'opus' }} onChange={() => {}} />)

    open()
    const manage = screen.getByRole('option', { name: 'Manage models' })
    fireEvent.pointerDown(manage)
    fireEvent.pointerUp(manage)
    fireEvent.mouseUp(manage)
    fireEvent.click(manage)

    expect(openSettings).toHaveBeenCalledWith({
      plugin: 'dia-agent-adapters',
      id: 'adapters',
      section: 'dia-claude-code/models'
    })
  })

  it('emits the adapter and model of the chosen option', () => {
    const onChange = vi.fn()
    render(<ModelPicker value={{ backend: CLAUDE, model: 'opus' }} onChange={onChange} />)

    open()
    const alpha = within(groupLabelled('Other Agent')).getByRole('option', { name: 'Alpha' })
    fireEvent.pointerDown(alpha)
    fireEvent.pointerUp(alpha)
    fireEvent.mouseUp(alpha)
    fireEvent.click(alpha)

    expect(onChange).toHaveBeenCalledWith({ backend: OTHER, model: 'alpha' })
  })
})
