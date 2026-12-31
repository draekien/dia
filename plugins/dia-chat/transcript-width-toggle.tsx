import { ToggleGroup, ToggleGroupItem } from '@dia/renderer-plugin'
import { useAtom } from '@effect/atom-react'
import { TranscriptWidth, transcriptWidthAtom } from './preferences'

const WIDTH_LABELS: Record<TranscriptWidth, string> = {
  narrow: 'Narrow',
  default: 'Default',
  wide: 'Wide'
}

/**
 * The Narrow / Default / Wide choice of the app-wide transcript width. Shows the stored width and
 * stores the one the user picks; place it wherever the setting is offered.
 */
export function TranscriptWidthToggle() {
  const [width, setWidth] = useAtom(transcriptWidthAtom)
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      aria-label="Transcript width"
      value={[width]}
      onValueChange={([value]) => {
        if (value !== undefined) setWidth(value as TranscriptWidth)
      }}
    >
      {TranscriptWidth.literals.map((option) => (
        <ToggleGroupItem key={option} value={option} className="flex-1">
          {WIDTH_LABELS[option]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
