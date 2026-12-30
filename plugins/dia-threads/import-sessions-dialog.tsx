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
  type ListInstance,
  ListRow,
  ListRowFact,
  ListRowLink,
  ListRowLoading,
  ListRowName,
  ListRowSelect,
  ListRowSubject,
  RelativeTime,
  type Selection,
  toast,
  useListKeyboard,
  useListRow,
  useSelection,
  useSelectionCheckbox
} from '@dia/renderer-plugin'
import type { ImportableSession, Project } from '@shared/domain/project'
import { Array as Arr, DateTime, Effect } from 'effect'
import { useEffect, useId, useState } from 'react'
import { LOST_CONNECTION } from './background-retirement'

type Listing =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Listed'; readonly sessions: ReadonlyArray<ImportableSession> }
  | { readonly _tag: 'Failed'; readonly reason: string }

const PROJECT_GONE = 'This project is no longer available.'
const LOADING_ROWS = ['loading-1', 'loading-2', 'loading-3']

/** Counts sessions in words: `1 session`, `3 sessions`. */
export const sessionsText = (count: number): string =>
  count === 1 ? '1 session' : `${count} sessions`

const importedText = (count: number): string =>
  count === 0 ? 'No sessions imported' : `Imported ${sessionsText(count)}`

const toIso = (epochMillis: number): string => DateTime.formatIso(DateTime.makeUnsafe(epochMillis))

const reportFailed = (reason: string): void => {
  toast.add({ title: 'Could not import sessions', description: reason, type: 'error' })
}

const reportImport = (project: Project, count: number | null): void => {
  if (count === null) {
    reportFailed(PROJECT_GONE)
    return
  }
  toast.add({ title: importedText(count), description: project.displayName })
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
        if (current)
          setListing(
            sessions === null
              ? { _tag: 'Failed', reason: PROJECT_GONE }
              : { _tag: 'Listed', sessions }
          )
      },
      (cause: unknown) => {
        Effect.runFork(
          Effect.logWarning('Could not list importable sessions', {
            projectId: project.projectId,
            cause
          })
        )
        if (current) setListing({ _tag: 'Failed', reason: LOST_CONNECTION })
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
    const ids = sessions
      .map((session) => session.sessionId)
      .filter((sessionId) => selected.includes(sessionId))
    if (!Arr.isReadonlyArrayNonEmpty(ids)) return
    actions.importSessions(project.projectId, ids).then(
      (count) => reportImport(project, count),
      (cause: unknown) => {
        Effect.runFork(
          Effect.logWarning('Could not import sessions', { projectId: project.projectId, cause })
        )
        reportFailed(LOST_CONNECTION)
      }
    )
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

function SessionRow({
  list,
  selection,
  session,
  now,
  onToggle
}: {
  readonly list: ListInstance
  readonly selection: Selection
  readonly session: ImportableSession
  readonly now: string
  readonly onToggle: (sessionId: string) => void
}) {
  const row = useListRow(list, session.sessionId)
  const checkbox = useSelectionCheckbox(selection, [session.sessionId])
  const untitled = session.title.trim() === ''
  return (
    <ListRow {...row.rowProps}>
      <ListRowSelect {...checkbox} label="Select" shortcut="X" className="visible" />
      <ListRowLink
        {...row.linkProps}
        render={<div />}
        className="cursor-pointer"
        onClick={() => onToggle(session.sessionId)}
      >
        <ListRowSubject>
          <ListRowName className={untitled ? 'text-muted-foreground' : undefined}>
            {untitled ? 'Untitled session' : session.title}
          </ListRowName>
        </ListRowSubject>
        <ListRowFact className="text-muted-foreground">
          <RelativeTime dateTime={toIso(session.startedAt)} now={now} />
        </ListRowFact>
      </ListRowLink>
    </ListRow>
  )
}

function ImportListing({
  listing,
  directory,
  now,
  selected,
  onSelectedChange,
  onToggle
}: ImportListingProps) {
  const selection = useSelection({
    selectedValues: selected,
    onSelectedValuesChange: onSelectedChange
  })
  const list = useListKeyboard({ selection })
  switch (listing._tag) {
    case 'Loading':
      return (
        <List aria-label="Sessions to import" aria-busy className="min-h-0">
          {LOADING_ROWS.map((key) => (
            <ListRowLoading key={key}>
              <ListRowSelect label="Select" />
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
    case 'Failed':
      return <ListingMessage title="Could not list sessions" description={listing.reason} />
    case 'Listed':
      if (listing.sessions.length === 0) {
        return (
          <ListingMessage
            title="No sessions to import"
            description="dia found no sessions for this directory that are not already threads:"
            directory={directory}
          />
        )
      }
      return (
        <List
          {...list.getListProps()}
          aria-label="Sessions to import"
          className="min-h-0 overflow-y-auto"
        >
          {listing.sessions.map((session) => (
            <SessionRow
              key={session.sessionId}
              list={list}
              selection={selection}
              session={session}
              now={now}
              onToggle={onToggle}
            />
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
          <p className="font-mono text-xs break-all text-foreground">{directory}</p>
        )}
      </EmptyHeader>
    </Empty>
  )
}
