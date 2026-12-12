import { Array as Arr, Option } from 'effect'
import type { MoveDirection, ProjectScripts, ScriptId, ThreadScript } from './calls'

const indexOf = (scripts: ProjectScripts, scriptId: ScriptId) =>
  Arr.findFirstIndex(scripts, (script) => script.id === scriptId)

/**
 * `scripts` with the first script of id `scriptId` moved one place by `by`. Returns `scripts`
 * itself when the move would leave the list, and `None` when no script has that id.
 */
export const moveScript = (
  scripts: ProjectScripts,
  scriptId: ScriptId,
  by: MoveDirection
): Option.Option<ProjectScripts> =>
  Option.map(indexOf(scripts, scriptId), (index) => {
    const target = index + by
    if (target < 0 || target >= scripts.length) return scripts
    const next = [...scripts]
    const [script] = next.splice(index, 1)
    if (script !== undefined) next.splice(target, 0, script)
    return next
  })

/** `scripts` without the first script of id `scriptId`; `None` when no script has that id. */
export const removeScript = (
  scripts: ProjectScripts,
  scriptId: ScriptId
): Option.Option<ProjectScripts> =>
  Option.map(indexOf(scripts, scriptId), (index) => Arr.remove(scripts, index))

/**
 * `scripts` with the first script of id `script.id` replaced by `script`, or with `script`
 * appended when no script has that id.
 */
export const saveScript = (scripts: ProjectScripts, script: ThreadScript): ProjectScripts =>
  Option.match(indexOf(scripts, script.id), {
    onNone: () => [...scripts, script],
    onSome: (index) => scripts.map((other, at) => (at === index ? script : other))
  })
