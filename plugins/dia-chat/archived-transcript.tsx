import { ImageGallery } from '@dia/renderer-plugin'
import { emptyPaneChatState } from '@dia-plugin/dia-run-events/chat'
import { useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { MessageView, transcriptColumn } from './pane'
import { paneChatAtom } from './pane-chat-atoms'
import { transcriptWidthAtom } from './preferences'
import { TranscriptItem, TranscriptScroller } from './transcript-scroller'

/**
 * The transcript of the archived agent in tab `paneId`, read-only: the messages of its stored
 * conversation with no composer, settings or rewind, above a caption that says the agent is
 * archived. Its images share one image viewer. Showing it starts no session. `cwd` is the tab's
 * working directory, for attachment paths.
 */
export function ArchivedTranscript({
  paneId,
  cwd
}: {
  readonly paneId: string
  readonly cwd: string
}): React.JSX.Element {
  const width = useAtomValue(transcriptWidthAtom)
  const loaded = useAtomValue(paneChatAtom(paneId))
  const chat = AsyncResult.getOrElse(loaded, () => emptyPaneChatState)
  const empty = AsyncResult.isSuccess(loaded) && chat.messages.length === 0
  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <TranscriptScroller
        contentClassName={transcriptColumn({ width })}
        overlay={
          <p className="border-t border-border py-3 text-center text-xs text-muted-foreground">
            {empty
              ? 'This thread is archived. Its transcript is empty.'
              : 'This thread is archived. Its transcript is read-only.'}
          </p>
        }
      >
        <ImageGallery label="Images in this thread">
          {chat.messages.map((message) => (
            <TranscriptItem key={message.id} anchor={message.role === 'user'}>
              <MessageView message={message} cwd={cwd} paneId={paneId} />
            </TranscriptItem>
          ))}
        </ImageGallery>
      </TranscriptScroller>
    </div>
  )
}
