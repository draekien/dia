import { type ChoiceItem, ChoiceToggle } from '@dia/renderer-plugin'
import type { SendMode } from '@dia-plugin/dia-agent-adapters/session'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { CornerDownRightIcon, ListEndIcon } from 'lucide-react'
import { sendModeAtom } from './preferences'

const SEND_MODE_ITEMS: ReadonlyArray<ChoiceItem<SendMode>> = [
  { value: 'queue', label: 'Queue', icon: ListEndIcon },
  { value: 'steer', label: 'Steer', icon: CornerDownRightIcon }
]

/**
 * The Queue / Steer choice of what Enter does while a turn runs. Shows the stored mode and stores
 * the one the user picks; place it wherever the setting is offered.
 */
export function SendModeToggle() {
  const mode = useAtomValue(sendModeAtom)
  const setMode = useAtomSet(sendModeAtom)
  return <ChoiceToggle label="Send mode" items={SEND_MODE_ITEMS} value={mode} onChange={setMode} />
}
