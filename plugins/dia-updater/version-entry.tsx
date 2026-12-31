import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@dia/renderer-plugin'
import { openAbout } from './about-host'
import { useAppVersion } from './hooks/use-app-version'

/**
 * The status bar entry that shows the running dia version as `v<version>` and opens the About dia
 * dialog on click. Renders nothing until the version has loaded. Add it to `StatusBarItemsSlot`;
 * it takes no props.
 */
export function VersionEntry() {
  const version = useAppVersion()
  if (version === undefined) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="font-mono font-normal text-muted-foreground"
            onClick={openAbout}
          />
        }
      >
        {`v${version}`}
      </TooltipTrigger>
      <TooltipContent side="top">About dia</TooltipContent>
    </Tooltip>
  )
}
