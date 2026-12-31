import { type EntryLabel, ListSlot } from '@dia/plugin'
import type { ComponentType } from 'react'

/** A part of a Settings page the page reported showing: `id` is its key, `label` its breadcrumb text. */
export interface SettingsSection {
  readonly id: string
  readonly label: string
}

/**
 * What the Settings dialog passes a page. `requestedSection` is the section the page should show:
 * the `section` of the location the dialog was opened with, replaced by each section the page
 * reports, and `undefined` when the dialog opens on this page with no section. `lastSection` is
 * the `id` the page last reported. Call `onSectionShown` whenever the section shown changes; the
 * dialog shows its `label` as the last breadcrumb.
 */
export interface SettingsPageProps {
  readonly requestedSection: string | undefined
  readonly lastSection: string | undefined
  readonly onSectionShown: (section: SettingsSection | undefined) => void
}

/** The nav groups of the Settings dialog, in the order the nav shows them. */
export const SETTINGS_GROUPS = [
  { id: 'app', label: 'App' },
  { id: 'agents', label: 'Agents' },
  { id: 'projects', label: 'Projects' },
  { id: 'plugins', label: 'Plugins' }
] as const

/** The id of a Settings nav group: the group a page's nav entry shows under. */
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]['id']

/**
 * A page of the Settings dialog. `label` is its nav entry and breadcrumb; `component` draws the
 * page body. `group` is the nav group it shows under; a page without one, or with an id not in
 * `SETTINGS_GROUPS`, shows under `plugins`. `order` orders the pages within a group.
 */
export interface SettingsPage extends EntryLabel {
  readonly id: string
  readonly order: number
  readonly group?: SettingsGroup
  readonly icon: ComponentType<{ readonly className?: string }>
  readonly component: ComponentType<SettingsPageProps>
}

/**
 * The Settings dialog's pages, declared by the settings plugin. Add a page with
 * `addEntry(ctx, SettingsPagesSlot, page)`, and open it with `SettingsUiKey`'s `open({ plugin, id })`.
 */
export const SettingsPagesSlot = ListSlot.make<SettingsPage>('settings.pages')

/** A button above the Settings › Plugins list: `label` is its text, `run` its click handler. */
export interface PluginPageAction extends EntryLabel {
  readonly id: string
  readonly order: number
  readonly icon: ComponentType<{ readonly className?: string }>
  readonly run: () => void
}

/**
 * The buttons above the Settings › Plugins list, declared by the settings plugin. Add one with
 * `addEntry(ctx, PluginPageActionsSlot, action)`; they show in `order`.
 */
export const PluginPageActionsSlot = ListSlot.make<PluginPageAction>('settings.pluginActions')

/** A row of Settings › General: `label` names the setting and `component` is its control. */
export interface GeneralSettingsRow extends EntryLabel {
  readonly id: string
  readonly order: number
  readonly component: ComponentType
}

/**
 * The rows of Settings › General, declared by the settings plugin. Add one with
 * `addEntry(ctx, GeneralSettingsSlot, row)`; they show in `order`.
 */
export const GeneralSettingsSlot = ListSlot.make<GeneralSettingsRow>('settings.general')
