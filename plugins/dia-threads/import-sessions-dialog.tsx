import {
  actions,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Label,
  List,
  ListRow,
  ListRowFact,
  ListRowLink,
  ListRowLoading,
  ListRowName,
  ListRowSelect,
  ListRowSubject,
  RelativeTime,
  toast
} from '@dia/renderer-plugin'
import type { SessionId } from '@shared/domain/pane'
import type { ImportableSession, Project } from '@shared/domain/project'
import { DateTime } from 'effect'
import { useEffect, useId, useState } from 'react'

type Listing =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Listed'; readonly sessions: ReadonlyArray<ImportableSession> }
  | { readonly _tag: 'Gone' }
  | { readonly _tag: 'Lost' }

const PROJECT_GONE = 'This project is no longer available.'
const CONNECTION_LOST = "The connection to dia's background process was lost."
const LOADING_ROWS = ['loading-1', 'loading-2', 'loading-3']

const sessionsText = (count: number): string => (count === 1 ? '1 session' : `${count} sessions`)

const importedText = (count: number): string =>
  count === 0 ? 'No sessions imported' : `Imported ${sessionsText(count)}`

const toIso = (epochMillis: number): string => DateTime.formatIso(DateTime.makeUnsafe(epochMillis))

const reportImport = (project: Project, count: number | null): void => {
  if (count === null) {
    toast.add({ title: 'Could not import sessions', description: PROJECT_GONE, type: 'error' })
    return
  }
  toast.add({ title: importedText(count), description: project.displayName })
}

const reportLost = (): void => {
  toast.add({ title: 'Could not import sessions', description: CONNECTION_LOST, type: 'error' })
}

interface ImportSessionsDialogProps {
  readonly project: Project
  readonly onClose: () => void
  /** The element focus returns to when the dialog closes; `null` or a detached element falls back to the dialog's default. */
  readonly returnFocus?: HTMLElement | null
}

/**
 * Lists the sessions project `project` can import, newest first, lets the user tick them, and
 * imports the ticked ones as threads that have not started, reporting the result in a toast.
 * Closes on confirm or cancel through `onClose`.
 */
export function ImportSessionsDialog({ project, onClose, returnFocus }: ImportSessionsDialogProps) {
  const [listing, setListing] = useState<Listing>({ _tag: 'Loading' })
  const [selected, setSelected] = useState<ReadonlyArray<string>>([])
  const [now] = useState(() => DateTime.formatIso(DateTime.nowUnsafe()))
  const selectAllId = useId()

  useEffect(() => {
    let current = true
    actions.listImportableSessions(project.projectId).then(
      (sessions) => {
        if (current) setListing(sessions === null ? { _tag: 'Gone' } : { _tag: 'Listed', sessions })
      },
      () => {
        if (current) setListing({ _tag: 'Lost' })
      }
    )
    return () => {
      current = false
    }
  }, [project.projectId])

  const sessions = listing._tag === 'Listed' ? listing.sessions : []
  const allSelected = sessions.length > 0 && selected.length === sessions.length

  const toggle = (sessionId: string) =>
    setSelected((current) =>
      current.includes(sessionId)
        ? current.filter((id) => id !== sessionId)
        : [...current, sessionId]
    )

  const confirm = () => {
    const [first, ...rest] = sessions
      .map((session) => session.sessionId)
      .filter((sessionId) => selected.includes(sessionId))
    if (first === undefined) return
    const ids: [SessionId, ...Array<SessionId>] = [first, ...rest]
    actions
      .importSessions(project.projectId, ids)
      .then((count) => reportImport(project, count), reportLost)
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[80vh] flex-col sm:max-w-xl"
        finalFocus={() => (returnFocus?.isConnected === true ? returnFocus : null)}
      >
        <DialogHeader>
          <DialogTitle>Import existing sessions</DialogTitle>
          <DialogDescription>
            Each session you tick becomes a thread in {project.displayName}. A thread starts when
            you open it.
          </DialogDescription>
        </DialogHeader>
        <ImportListing
          listing={listing}
          directory={project.directory}
          now={now}
          selected={selected}
          onSelectedChange={setSelected}
          onToggle={toggle}
        />
        <DialogFooter className="items-center sm:justify-between">
          {sessions.length > 0 ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id={selectAllId}
                checked={allSelected}
                onCheckedChange={(checked) =>
                  setSelected(checked ? sessions.map((session) => session.sessionId) : [])
                }
              />
              <Label htmlFor={selectAllId}>Select all</Label>
            </div>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={selected.length === 0} onClick={confirm}>
              {selected.length === 0 ? 'Import' : `Import ${sessionsText(selected.length)}`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface ImportListingProps {
  readonly listing: Listing
  readonly directory: string
  readonly now: string
  readonly selected: ReadonlyArray<string>
  readonly onSelectedChange: (values: ReadonlyArray<string>) => void
  readonly onToggle: (sessionId: string) => void
}

function ImportListing({
  listing,
  directory,
  now,
  selected,
  onSelectedChange,
  onToggle
}: ImportListingProps) {
  switch (listing._tag) {
    case 'Loading':
      return (
        <List aria-label="Sessions to import" aria-busy className="min-h-0">
          {LOADING_ROWS.map((key) => (
            <ListRowLoading key={key}>
              <ListRowSelect />
              <ListRowLink>
                <ListRowSubject>
                  <ListRowName />
                </ListRowSubject>
                <ListRowFact />
              </ListRowLink>
            </ListRowLoading>
          ))}
        </List>
      )
    case 'Gone':
      return <ListingMessage title="Could not list sessions" description={PROJECT_GONE} />
    case 'Lost':
      return <ListingMessage title="Could not list sessions" description={CONNECTION_LOST} />
    case 'Listed':
      if (listing.sessions.length === 0) {
        return (
          <ListingMessage
            title="No sessions to import"
            description="Every session Claude Code holds for this directory is already a thread:"
            directory={directory}
          />
        )
      }
      return (
        <List
          aria-label="Sessions to import"
          className="min-h-0 overflow-y-auto"
          selectedValues={selected}
          onSelectedValuesChange={onSelectedChange}
        >
          {listing.sessions.map((session) => (
            <ListRow key={session.sessionId} value={session.sessionId}>
              <ListRowSelect className="visible" />
              <ListRowLink
                render={<div />}
                className="cursor-pointer"
                onClick={() => onToggle(session.sessionId)}
              >
                <ListRowSubject>
                  <ListRowName
                    className={session.title.trim() === '' ? 'text-muted-foreground' : undefined}
                  >
                    {session.title.trim() === '' ? 'Untitled session' : session.title}
                  </ListRowName>
                </ListRowSubject>
                <ListRowFact className="text-muted-foreground">
                  <RelativeTime dateTime={toIso(session.startedAt)} now={now} />
                </ListRowFact>
              </ListRowLink>
            </ListRow>
          ))}
        </List>
      )
  }
}

interface ListingMessageProps {
  readonly title: string
  readonly description: string
  readonly directory?: string
}

function ListingMessage({ title, description, directory }: ListingMessageProps) {
  return (
    <Empty className="py-8">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
        {directory !== undefined && (
          <p className="font-mono text-xs break-all text-ink">{directory}</p>
        )}
      </EmptyHeader>
    </Empty>
  )
}
