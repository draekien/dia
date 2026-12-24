import { ListSlot } from '@dia/plugin'
import type { ComponentType } from 'react'

/**
 * One tab of an adapter's settings. `id` is unique within its panel and has no `/`; `label` is the
 * tab's text. The page draws `component` inside its centred column, so it adds no outer padding.
 */
export interface AdapterTab {
  readonly id: string
  readonly label: string
  readonly component: ComponentType
}

/**
 * The settings of one adapter plugin on the Adapters page. `id` is the adapter plugin's name.
 * `label` replaces that name in the adapter picker and the breadcrumb, `statusLine` draws the text
 * beside the picker while the adapter is selected, and `tabs` draws the adapter's settings, one
 * tab at a time, starting with the first. `order` is not used: adapters follow the plugin list.
 */
export interface AdapterPanel {
  readonly id: string
  readonly order: number
  readonly label: string
  readonly statusLine: ComponentType
  readonly tabs: readonly [AdapterTab, ...ReadonlyArray<AdapterTab>]
}

/** The adapter panels of the Adapters page, declared by the adapters plugin. Add one with `addEntry(ctx, AdapterPanelsSlot, panel)`. */
export const AdapterPanelsSlot = ListSlot.make<AdapterPanel>('adapters.panels')
