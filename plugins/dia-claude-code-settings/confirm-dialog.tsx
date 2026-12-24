import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@dia/renderer-plugin'

/** A removal waiting for the user to confirm it. */
export interface Confirmation {
  readonly title: string
  readonly description: string
  /** The label of the button that runs `confirm`. */
  readonly action: string
  readonly confirm: () => void
}

/** Asks before a removal; open while `confirmation` is given. */
export function ConfirmDialog({
  confirmation,
  onClose
}: {
  readonly confirmation: Confirmation | undefined
  readonly onClose: () => void
}) {
  return (
    <AlertDialog
      open={confirmation !== undefined}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      {confirmation === undefined ? null : (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmation.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                confirmation.confirm()
                onClose()
              }}
            >
              {confirmation.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}
