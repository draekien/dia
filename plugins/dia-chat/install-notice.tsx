import { Button, CLAUDE_CODE_SETTINGS, openSettings } from '@dia/renderer-plugin'
import { type AdapterStatus, installProblem } from '@dia-plugin/dia-agent-adapters/models'

/**
 * A neutral one-line notice explaining why agents cannot start with the install in `status`,
 * with a button that opens the Claude Code page of the Settings dialog. Renders nothing when {@link installProblem} finds
 * no problem.
 */
export function InstallNotice({ status }: { readonly status: AdapterStatus | undefined }) {
  const problem = installProblem(status)
  if (problem === undefined) return null
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">{problem}</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => openSettings(CLAUDE_CODE_SETTINGS)}
      >
        Open Settings
      </Button>
    </p>
  )
}
