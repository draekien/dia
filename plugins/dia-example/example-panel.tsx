import type { PaneId } from '@dia-plugin/dia-workspace/workspace'

/** The example plugin's right panel body: names the pane it is shown for. */
export function ExamplePanel({ paneId }: { readonly paneId: PaneId }) {
  return (
    <div className="flex flex-col gap-2 p-3 text-sm">
      <p className="text-foreground">The example plugin added this panel.</p>
      <p className="text-muted-foreground">
        Pane <span className="font-mono text-xs">{paneId}</span>
      </p>
    </div>
  )
}
