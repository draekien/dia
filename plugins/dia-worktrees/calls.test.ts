import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { ChosenWorktreesFolder } from './calls'

const accepts = Schema.is(ChosenWorktreesFolder)

describe('ChosenWorktreesFolder', () => {
  it.each([
    ['a Windows drive path with a backslash', 'F:\\Dev\\.worktrees'],
    ['a Windows drive path with a forward slash', 'F:/Dev/.worktrees'],
    ['a POSIX absolute path', '/home/me/worktrees']
  ])('accepts %s', (_name, folder) => {
    expect(accepts(folder)).toBe(true)
  })

  it.each([
    ['an empty string', ''],
    ['a relative path', 'worktrees'],
    ['a drive-relative path', 'F:worktrees'],
    ['a path relative to the current drive', '\\Dev\\worktrees'],
    ['a UNC share', '\\\\server\\share\\worktrees'],
    ['a path with a leading space', ' /home/me/worktrees'],
    ['a path with a trailing space', '/home/me/worktrees ']
  ])('rejects %s', (_name, folder) => {
    expect(accepts(folder)).toBe(false)
  })
})
