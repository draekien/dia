import { describe, expect, it } from '@effect/vitest'
import { Option } from 'effect'
import { ManualOnly, ScriptId, type ThreadScript } from './calls'
import { moveScript, removeScript, saveScript } from './script-edits'

const script = (name: string, n: number): ThreadScript => ({
  id: ScriptId.make(`10000000-0000-4000-8000-00000000000${n}`),
  name,
  command: `${name.toLowerCase()}-command`,
  worktreeOnly: false,
  trigger: ManualOnly.make({})
})

const install = script('Install', 1)
const seed = script('Seed', 2)
const serve = script('Serve', 3)
const unknown = ScriptId.make('10000000-0000-4000-8000-000000000009')
const names = (scripts: Option.Option<ReadonlyArray<ThreadScript>>) =>
  Option.map(scripts, (list) => list.map((each) => each.name))

describe('moveScript', () => {
  it('moves a script one place later', () => {
    expect(names(moveScript([install, seed, serve], install.id, 1))).toEqual(
      Option.some(['Seed', 'Install', 'Serve'])
    )
  })

  it('moves a script one place earlier', () => {
    expect(names(moveScript([install, seed, serve], serve.id, -1))).toEqual(
      Option.some(['Install', 'Serve', 'Seed'])
    )
  })

  it('returns the same list when the first script moves up', () => {
    const scripts = [install, seed]

    expect(moveScript(scripts, install.id, -1)).toEqual(Option.some(scripts))
    expect(Option.getOrThrow(moveScript(scripts, install.id, -1))).toBe(scripts)
  })

  it('returns the same list when the last script moves down', () => {
    const scripts = [install, seed]

    expect(Option.getOrThrow(moveScript(scripts, seed.id, 1))).toBe(scripts)
  })

  it('returns None for a script that is not in the list', () => {
    expect(moveScript([install, seed], unknown, 1)).toEqual(Option.none())
  })
})

describe('removeScript', () => {
  it('removes the script with the id', () => {
    expect(names(removeScript([install, seed, serve], seed.id))).toEqual(
      Option.some(['Install', 'Serve'])
    )
  })

  it('returns None for a script that is not in the list', () => {
    expect(removeScript([install, seed], unknown)).toEqual(Option.none())
  })
})

describe('saveScript', () => {
  it('replaces the script with the same id in place', () => {
    const renamed = { ...seed, name: 'Seed database' }

    expect(saveScript([install, seed, serve], renamed).map((each) => each.name)).toEqual([
      'Install',
      'Seed database',
      'Serve'
    ])
  })

  it('appends a script whose id is not in the list', () => {
    expect(saveScript([install], serve).map((each) => each.name)).toEqual(['Install', 'Serve'])
  })
})
