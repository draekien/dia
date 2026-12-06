// @effect-diagnostics-next-line nodeBuiltinImport:off -- settleProfile is synchronous node:fs code, so the fixtures are built the same way.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the expected paths use the same node:path joins as profileOf.
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isLinkedWorktree,
  type Profile,
  ProfileInPlace,
  ProfileLegacyIgnored,
  ProfileMoved,
  ProfileMoveFailed,
  profileMoveOf,
  profileOf,
  settleProfile
} from './profile'

const appData = join('C:', 'Users', 'someone', 'AppData', 'Roaming')
const build = {
  appData,
  appName: 'dia',
  isPackaged: true,
  appPath: join('F:', 'Dev', 'dia'),
  isLinkedWorktree: false,
  userDataDir: ''
}
const lockPath = join(appData, 'dia', '.profile.lock')

describe('profileOf', () => {
  it('keeps stable in <appData>/dia with no earlier folder and no lock', () => {
    expect(profileOf(build)).toEqual({ userData: join(appData, 'dia'), legacy: null, lock: null })
  })

  it('puts nightly in <appData>/dia/nightly and moves <appData>/dia-nightly', () => {
    expect(profileOf({ ...build, appName: 'dia-nightly' })).toEqual({
      userData: join(appData, 'dia', 'nightly'),
      legacy: join(appData, 'dia-nightly'),
      lock: lockPath
    })
  })

  it('puts the main checkout dev build in <appData>/dia/dev and moves <appData>/dia-dev', () => {
    expect(profileOf({ ...build, appName: 'dia-dev', isPackaged: false })).toEqual({
      userData: join(appData, 'dia', 'dev'),
      legacy: join(appData, 'dia-dev'),
      lock: lockPath
    })
  })

  it('puts a linked worktree dev build in <appData>/dia/dev/profiles/<folder name>', () => {
    const worktree = {
      ...build,
      appName: 'dia-dev',
      isPackaged: false,
      appPath: join('F:', 'Dev', '.worktrees', 'dia', 't3-5f48b165'),
      isLinkedWorktree: true
    }
    expect(profileOf(worktree)).toEqual({
      userData: join(appData, 'dia', 'dev', 'profiles', 't3-5f48b165'),
      legacy: null,
      lock: lockPath
    })
  })

  it('uses --user-data-dir, made absolute, for any build and moves nothing', () => {
    const explicit = {
      ...build,
      appName: 'dia-dev',
      isPackaged: false,
      userDataDir: 'verify/profile'
    }
    expect(profileOf(explicit)).toEqual({
      userData: resolve('verify/profile'),
      legacy: null,
      lock: null
    })
  })
})

describe('with a temp directory', () => {
  let root = ''
  const at = (...parts: ReadonlyArray<string>) => join(root, ...parts)
  const profile = (overrides: Partial<Profile> = {}): Profile => ({
    userData: at('dia', 'dev'),
    legacy: at('dia-dev'),
    lock: at('dia', '.profile.lock'),
    ...overrides
  })
  const write = (path: string, content: string) => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dia-profile-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  describe('isLinkedWorktree', () => {
    it('is true when .git is a file', () => {
      write(at('.git'), 'gitdir: F:/Dev/dia/.git/worktrees/t3')
      expect(isLinkedWorktree(root)).toBe(true)
    })

    it('is false when .git is a directory', () => {
      mkdirSync(at('.git'))
      expect(isLinkedWorktree(root)).toBe(false)
    })

    it('is false when there is no .git', () => {
      expect(isLinkedWorktree(root)).toBe(false)
    })
  })

  describe('settleProfile', () => {
    it('moves the earlier folder with its files when the new folder is missing', () => {
      write(at('dia-dev', 'host.db'), 'threads')

      const settled = settleProfile(profile())

      expect(settled).toEqual(
        ProfileMoved.make({
          userData: at('dia', 'dev'),
          move: { from: at('dia-dev'), to: at('dia', 'dev') }
        })
      )
      expect(readdirSync(at('dia', 'dev'))).toEqual(['host.db'])
      expect(readdirSync(root)).not.toContain('dia-dev')
    })

    it('keeps worktree profiles that were created in the new folder before the move', () => {
      write(at('dia-dev', 'host.db'), 'threads')
      write(at('dia', 'dev', 'profiles', 't3', 'host.db'), 'worktree threads')

      const settled = settleProfile(profile())

      expect(settled._tag).toBe('ProfileMoved')
      expect(readdirSync(at('dia', 'dev')).sort()).toEqual(['host.db', 'profiles'])
      expect(readdirSync(at('dia', 'dev', 'profiles', 't3'))).toEqual(['host.db'])
      expect(readdirSync(at('dia'))).not.toContain('dev.profiles-moving')
    })

    it('moves the earlier folder into an empty new folder', () => {
      write(at('dia-dev', 'host.db'), 'threads')
      mkdirSync(at('dia', 'dev'), { recursive: true })

      expect(settleProfile(profile())._tag).toBe('ProfileMoved')
      expect(readdirSync(at('dia', 'dev'))).toEqual(['host.db'])
    })

    it('leaves both folders alone when the new folder already holds a profile', () => {
      write(at('dia-dev', 'host.db'), 'old')
      write(at('dia', 'dev', 'host.db'), 'new')

      const settled = settleProfile(profile())

      expect(settled).toEqual(
        ProfileLegacyIgnored.make({
          userData: at('dia', 'dev'),
          move: { from: at('dia-dev'), to: at('dia', 'dev') }
        })
      )
      expect(readdirSync(at('dia-dev'))).toEqual(['host.db'])
    })

    it('reports the move still to record when the earlier folder is already gone', () => {
      expect(settleProfile(profile())).toEqual(
        ProfileInPlace.make({
          userData: at('dia', 'dev'),
          move: { from: at('dia-dev'), to: at('dia', 'dev') }
        })
      )
    })

    it('creates the folder of a build with no earlier folder and records nothing', () => {
      const worktree = at('dia', 'dev', 'profiles', 't3')

      expect(settleProfile(profile({ userData: worktree, legacy: null }))).toEqual(
        ProfileInPlace.make({ userData: worktree, move: null })
      )
      expect(readdirSync(at('dia', 'dev', 'profiles'))).toEqual(['t3'])
    })

    it('uses the earlier folder when the move fails, and keeps it', () => {
      write(at('dia-dev', 'host.db'), 'threads')
      write(at('blocked'), 'a file where the new folder parent must be')

      const settled = settleProfile(profile({ userData: at('blocked', 'dev') }))

      expect(settled._tag).toBe('ProfileMoveFailed')
      expect(settled.userData).toBe(at('dia-dev'))
      expect(readdirSync(at('dia-dev'))).toEqual(['host.db'])
    })

    it('puts back worktree profiles that a stopped move left aside', () => {
      write(at('dia', 'dev', 'host.db'), 'moved threads')
      write(at('dia', 'dev.profiles-moving', 't3', 'host.db'), 'worktree threads')

      settleProfile(profile({ legacy: null }))

      expect(readdirSync(at('dia', 'dev', 'profiles'))).toEqual(['t3'])
      expect(readdirSync(at('dia'))).not.toContain('dev.profiles-moving')
    })

    it('takes over a lock last touched in 1970, older than 60 seconds, and releases it', () => {
      write(at('dia-dev', 'host.db'), 'threads')
      mkdirSync(at('dia', '.profile.lock'), { recursive: true })
      utimesSync(at('dia', '.profile.lock'), 0, 0)

      expect(settleProfile(profile())._tag).toBe('ProfileMoved')
      expect(readdirSync(at('dia'))).not.toContain('.profile.lock')
    })

    it('does nothing for a profile outside <appData>/dia', () => {
      const explicit = at('verify', 'profile')
      expect(settleProfile({ userData: explicit, legacy: null, lock: null })).toEqual(
        ProfileInPlace.make({ userData: explicit, move: null })
      )
    })
  })
})

describe('profileMoveOf', () => {
  const move = { from: 'C:\\a\\dia-dev', to: 'C:\\a\\dia\\dev' }

  it('is null when the move failed', () => {
    expect(
      profileMoveOf(ProfileMoveFailed.make({ userData: move.from, message: 'EBUSY' }))
    ).toBeNull()
  })

  it('is the move of every other outcome', () => {
    expect(profileMoveOf(ProfileMoved.make({ userData: move.to, move }))).toEqual(move)
    expect(profileMoveOf(ProfileLegacyIgnored.make({ userData: move.to, move }))).toEqual(move)
  })
})
