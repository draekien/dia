import type { ComponentType } from 'react'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group'

/** One choice of a {@link ChoiceToggle}: the value it stands for, its text and its icon. */
export interface ChoiceItem<Value extends string> {
  readonly value: Value
  readonly label: string
  readonly icon: ComponentType
}

/**
 * A choice of exactly one of `items`, each drawn with its icon and label. `label` is the
 * accessible name of the group; `onChange` receives the value the user picks, and is not called
 * when the chosen one is picked again.
 */
export function ChoiceToggle<Value extends string>({
  label,
  items,
  value,
  onChange
}: {
  readonly label: string
  readonly items: ReadonlyArray<ChoiceItem<Value>>
  readonly value: Value
  readonly onChange: (value: Value) => void
}) {
  return (
    <ToggleGroup
      value={[value]}
      onValueChange={([next]) => {
        if (next !== undefined) onChange(next as Value)
      }}
      variant="outline"
      size="sm"
      aria-label={label}
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.value} value={item.value} aria-label={item.label}>
          <item.icon />
          <span>{item.label}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
