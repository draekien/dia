// @effect-diagnostics-next-line nodeBuiltinImport:off -- the profile is settled synchronously at module top level, before app.setPath('userData') and outside any Effect.
import { execFileSync } from 'node:child_process'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- see above.
import { mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- see above.
import { basename, dirname, join, resolve } from 'node:path'
import { PathsMoved } from '@shared/plugin/paths-moved'
import { Effect, Schema } from 'effect'

/**
 * Where one build of dia keeps its data: `userData`; the folder an earlier version of dia used for
 * the same build (`legacy`), or null when there is none; and the lock directory that every build
 * sharing `<appData>/dia` holds while it settles its profile (`lock`), or null when the profile
 * lies outside `<appData>/dia`.
 */
export const Profile = Schema.Struct({
  userData: Schema.String,
  legacy: Schema.NullOr(Schema.String),
  lock: Schema.NullOr(Schema.String)
})
export type Profile = typeof Profile.Type

/**
 * The profile is at `userData`. `move` is the move the Host records once, or null when this build
 * has no earlier folder.
 */
export const ProfileInPlace = Schema.TaggedStruct('ProfileInPlace', {
  userData: Schema.String,
  move: Schema.NullOr(PathsMoved)
})

/** This launch moved the earlier folder `move.from` to `move.to`, which is `userData`. */
export const ProfileMoved = Schema.TaggedStruct('ProfileMoved', {
  userData: Schema.String,
  move: PathsMoved
})

/** The move failed with `message`; this launch uses the earlier folder, which is `userData`. */
export const ProfileMoveFailed = Schema.TaggedStruct('ProfileMoveFailed', {
  userData: Schema.String,
  message: Schema.String
})

/**
 * Both folders hold a profile: `move.to` (`userData`) is used and the earlier folder `move.from`
 * is left alone until the user deletes it.
 */
export const ProfileLegacyIgnored = Schema.TaggedStruct('ProfileLegacyIgnored', {
  userData: Schema.String,
  move: PathsMoved
})

/** What {@link settleProfile} decided. Every variant carries the `userData` this launch uses. */
export const ProfileSettled = Schema.Union([
  ProfileInPlace,
  ProfileMoved,
  ProfileMoveFailed,
  ProfileLegacyIgnored
])
export type ProfileSettled = typeof ProfileSettled.Type

const PROFILES = 'profiles'
const ASIDE_SUFFIX = '.profiles-moving'
const LOCK_NAME = '.profile.lock'
const LOCK_WAIT_STEP_MS = 100
const LOCK_WAIT_LIMIT_MS = 10_000
const LOCK_STALE_MS = 60_000
const FSMONITOR_STOP_TIMEOUT_MS = 5_000

/** True when `<appPath>/.git` is a file. False when it is a directory or does not exist. Never throws. */
export const isLinkedWorktree = (appPath: string): boolean => {
  try {
    return statSync(join(appPath, '.git')).isFile()
  } catch {
    return false
  }
}

/**
 * The profile of a build: stable keeps `<appData>/<appName>`; nightly uses `<appData>/dia/nightly`
 * and moves `<appData>/dia-nightly`; the unpackaged build of the main checkout uses
 * `<appData>/dia/dev` and moves `<appData>/dia-dev`; the unpackaged build of a linked worktree uses
 * `<appData>/dia/dev/profiles/<worktree folder name>`. A non-empty `userDataDir` (the value of
 * `--user-data-dir`) wins over all of them and moves nothing. Pure.
 */
export const profileOf = (build: {
  readonly appData: string
  readonly appName: string
  readonly isPackaged: boolean
  readonly appPath: string
  readonly isLinkedWorktree: boolean
  readonly userDataDir: string
}): Profile => {
  const root = join(build.appData, 'dia')
  const lock = join(root, LOCK_NAME)
  if (build.userDataDir !== '') {
    return { userData: resolve(build.userDataDir), legacy: null, lock: null }
  }
  if (build.isPackaged) {
    return build.appName === 'dia-nightly'
      ? { userData: join(root, 'nightly'), legacy: join(build.appData, 'dia-nightly'), lock }
      : { userData: join(build.appData, build.appName), legacy: null, lock: null }
  }
  return build.isLinkedWorktree
    ? { userData: join(root, 'dev', PROFILES, basename(build.appPath)), legacy: null, lock }
    : { userData: join(root, 'dev'), legacy: join(build.appData, 'dia-dev'), lock }
}

/** The move the Host records for `settled`: null for {@link ProfileMoveFailed}, otherwise `settled.move`. */
export const profileMoveOf = (settled: ProfileSettled): PathsMoved | null =>
  settled._tag === 'ProfileMoveFailed' ? null : settled.move

const existsOrUnknown = (path: string): boolean => {
  try {
    statSync(path)
    return true
  } catch (error) {
    return !isNotFound(error)
  }
}

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

type Occupancy = 'missing' | 'empty' | 'profiles-only' | 'occupied'

const occupancyOf = (folder: string): Occupancy => {
  try {
    const entries = readdirSync(folder)
    if (entries.length === 0) return 'empty'
    return entries.every((entry) => entry === PROFILES) ? 'profiles-only' : 'occupied'
  } catch (error) {
    return isNotFound(error) ? 'missing' : 'occupied'
  }
}

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

const acquireLock = (lock: string): boolean => {
  mkdirSync(dirname(lock), { recursive: true })
  for (let waited = 0; waited <= LOCK_WAIT_LIMIT_MS; waited += LOCK_WAIT_STEP_MS) {
    try {
      mkdirSync(lock)
      return true
    } catch {
      try {
        // @effect-diagnostics-next-line globalDate:off -- the stale-lock check runs synchronously before any Effect runtime exists.
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmdirSync(lock)
      } catch {}
      sleepSync(LOCK_WAIT_STEP_MS)
    }
  }
  return false
}

const releaseLock = (lock: string): void => {
  try {
    rmdirSync(lock)
  } catch {}
}

const stopFsmonitors = (legacy: string): void => {
  const trees = join(legacy, 'plugins', 'dia-worktrees', 'trees')
  let names: ReadonlyArray<string> = []
  try {
    names = readdirSync(trees)
  } catch {
    return
  }
  for (const name of names) {
    try {
      execFileSync('git', ['-C', join(trees, name), 'fsmonitor--daemon', 'stop'], {
        stdio: 'ignore',
        timeout: FSMONITOR_STOP_TIMEOUT_MS,
        windowsHide: true
      })
    } catch {}
  }
}

const restoreAside = (userData: string): void => {
  const aside = `${userData}${ASIDE_SUFFIX}`
  if (!existsOrUnknown(aside) || existsOrUnknown(join(userData, PROFILES))) return
  try {
    mkdirSync(userData, { recursive: true })
    renameSync(aside, join(userData, PROFILES))
  } catch {}
}

const moveInto = (legacy: string, userData: string, occupancy: Occupancy): void => {
  if (occupancy === 'missing') {
    mkdirSync(dirname(userData), { recursive: true })
    renameSync(legacy, userData)
    return
  }
  const aside = `${userData}${ASIDE_SUFFIX}`
  const hasProfiles = occupancy === 'profiles-only'
  if (hasProfiles) renameSync(join(userData, PROFILES), aside)
  try {
    rmdirSync(userData)
    renameSync(legacy, userData)
  } catch (error) {
    if (hasProfiles) restoreAside(userData)
    throw error
  }
  if (hasProfiles) restoreAside(userData)
}

const moveOf = (legacy: string | null, userData: string): PathsMoved | null =>
  legacy === null ? null : { from: legacy, to: userData }

const settleLegacy = (userData: string, legacy: string): ProfileSettled => {
  const move = { from: legacy, to: userData }
  if (!existsOrUnknown(legacy)) return ProfileInPlace.make({ userData, move })
  const occupancy = occupancyOf(userData)
  if (occupancy === 'occupied') return ProfileLegacyIgnored.make({ userData, move })
  stopFsmonitors(legacy)
  try {
    moveInto(legacy, userData, occupancy)
    return ProfileMoved.make({ userData, move })
  } catch (error) {
    return existsOrUnknown(legacy)
      ? ProfileMoveFailed.make({ userData: legacy, message: messageOf(error) })
      : ProfileInPlace.make({ userData, move })
  }
}

/**
 * Puts `profile` in place and returns what it decided; the caller then points `userData` at the
 * result's `userData`. When `profile.legacy` exists and `profile.userData` holds no profile, the
 * earlier folder is moved to `profile.userData`, keeping any worktree profiles already in its
 * `profiles` folder. When the move fails, this launch uses the earlier folder and a later launch
 * tries again. While it works it holds `profile.lock`, waiting up to 10 s for a simultaneous
 * launch that holds it. Synchronous and never throws, so it can run at module top level before
 * `app.setPath`.
 */
export const settleProfile = (profile: Profile): ProfileSettled => {
  const { userData, legacy, lock } = profile
  if (lock === null) return ProfileInPlace.make({ userData, move: null })
  let locked = false
  try {
    locked = acquireLock(lock)
  } catch {}
  if (!locked) {
    return legacy !== null && existsOrUnknown(legacy)
      ? ProfileMoveFailed.make({
          userData: legacy,
          message: `Another launch held ${lock} for ${LOCK_WAIT_LIMIT_MS / 1000} s`
        })
      : ProfileInPlace.make({ userData, move: moveOf(legacy, userData) })
  }
  try {
    restoreAside(userData)
    if (legacy === null) {
      try {
        mkdirSync(userData, { recursive: true })
      } catch {}
      return ProfileInPlace.make({ userData, move: null })
    }
    return settleLegacy(userData, legacy)
  } finally {
    releaseLock(lock)
  }
}

/**
 * Logs what {@link settleProfile} decided: info when the profile is in place or was moved, a warning
 * when the move failed or the earlier folder was left beside the new one. Run it once the file
 * logger is in place.
 */
export const logProfileSettled = (settled: ProfileSettled): Effect.Effect<void> => {
  switch (settled._tag) {
    case 'ProfileInPlace':
      return Effect.logInfo('Profile in place', { userData: settled.userData, move: settled.move })
    case 'ProfileMoved':
      return Effect.logInfo('Moved the earlier profile folder', settled.move)
    case 'ProfileMoveFailed':
      return Effect.logWarning('Could not move the earlier profile folder; using it this launch', {
        userData: settled.userData,
        message: settled.message
      })
    case 'ProfileLegacyIgnored':
      return Effect.logWarning(
        'An earlier profile folder exists beside the profile in use; delete it once its data is not needed',
        settled.move
      )
  }
}
