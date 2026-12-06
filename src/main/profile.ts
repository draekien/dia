// @effect-diagnostics-next-line nodeBuiltinImport:off -- the profile is settled synchronously at module top level, before app.setPath('userData') and outside any Effect.
import { execFileSync } from 'node:child_process'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- see above.
import { mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs'
// @effect-diagnostics-next-line nodeBuiltinImport:off -- see above.
import { basename, dirname, join, resolve } from 'node:path'
import { PathsMoved } from '@shared/plugin/paths-moved'
import { errorMessage } from '@shared/plugin/plugin-registry'
import { Duration, Effect, Schema } from 'effect'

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

/**
 * The move failed with `message`; this launch uses the earlier folder, which is `userData`, and
 * the Host records nothing (`move` is null).
 */
export const ProfileMoveFailed = Schema.TaggedStruct('ProfileMoveFailed', {
  userData: Schema.String,
  move: Schema.Null,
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

/**
 * What {@link settleProfile} decided. Every variant carries the `userData` this launch uses and the
 * `move` the Host records once, or null.
 */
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
const LOCK_WAIT_STEP = Duration.millis(100)
const LOCK_WAIT_LIMIT = Duration.seconds(10)
const LOCK_STALE = Duration.seconds(60)
const FSMONITOR_STOP_TIMEOUT = Duration.seconds(5)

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
  if (build.userDataDir !== '') {
    return { userData: resolve(build.userDataDir), legacy: null, lock: null }
  }
  const lock = join(root, LOCK_NAME)
  if (build.isPackaged) {
    return build.appName === 'dia-nightly'
      ? { userData: join(root, 'nightly'), legacy: join(build.appData, 'dia-nightly'), lock }
      : { userData: join(build.appData, build.appName), legacy: null, lock: null }
  }
  return build.isLinkedWorktree
    ? { userData: join(root, 'dev', PROFILES, basename(build.appPath)), legacy: null, lock }
    : { userData: join(root, 'dev'), legacy: join(build.appData, 'dia-dev'), lock }
}

const existsOrUnknown = (path: string): boolean => {
  try {
    statSync(path)
    return true
  } catch (error) {
    return !isNotFound(error)
  }
}

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof Error && 'code' in error && error.code === code

const isNotFound = (error: unknown): boolean => hasCode(error, 'ENOENT')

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

const ensureFolder = (folder: string): void => {
  try {
    mkdirSync(folder, { recursive: true })
  } catch {}
}

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

const acquireLock = (lock: string): string | null => {
  try {
    mkdirSync(dirname(lock), { recursive: true })
  } catch (error) {
    return errorMessage(error)
  }
  const step = Duration.toMillis(LOCK_WAIT_STEP)
  for (let waited = 0; waited <= Duration.toMillis(LOCK_WAIT_LIMIT); waited += step) {
    try {
      mkdirSync(lock)
      return null
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) return errorMessage(error)
      try {
        // @effect-diagnostics-next-line globalDate:off -- the stale-lock check runs synchronously before any Effect runtime exists.
        if (Date.now() - statSync(lock).mtimeMs > Duration.toMillis(LOCK_STALE)) rmdirSync(lock)
      } catch {}
      sleepSync(step)
    }
  }
  return `Another launch held ${lock} for ${Duration.format(LOCK_WAIT_LIMIT)}`
}

const releaseLock = (lock: string): void => {
  try {
    rmdirSync(lock)
  } catch {}
}

const stopFsmonitors = (legacy: string): void => {
  const trees = join(legacy, 'plugins', 'dia-worktrees', 'trees')
  try {
    for (const name of readdirSync(trees)) {
      try {
        execFileSync('git', ['-C', join(trees, name), 'fsmonitor--daemon', 'stop'], {
          stdio: 'ignore',
          timeout: Duration.toMillis(FSMONITOR_STOP_TIMEOUT),
          windowsHide: true
        })
      } catch {}
    }
  } catch {}
}

const restoreAside = (userData: string): void => {
  const aside = `${userData}${ASIDE_SUFFIX}`
  if (!existsOrUnknown(aside) || existsOrUnknown(join(userData, PROFILES))) return
  try {
    mkdirSync(userData, { recursive: true })
    renameSync(aside, join(userData, PROFILES))
  } catch {}
}

const moveInto = ({ from, to }: PathsMoved, occupancy: Occupancy): void => {
  if (occupancy === 'missing') {
    mkdirSync(dirname(to), { recursive: true })
    renameSync(from, to)
    return
  }
  const hasProfiles = occupancy === 'profiles-only'
  if (hasProfiles) renameSync(join(to, PROFILES), `${to}${ASIDE_SUFFIX}`)
  try {
    rmdirSync(to)
    renameSync(from, to)
  } finally {
    if (hasProfiles) restoreAside(to)
  }
}

const notMoved = (move: PathsMoved, message: string): ProfileSettled =>
  existsOrUnknown(move.from)
    ? ProfileMoveFailed.make({ userData: move.from, move: null, message })
    : ProfileInPlace.make({ userData: move.to, move })

const settleMove = (move: PathsMoved): ProfileSettled => {
  const userData = move.to
  if (!existsOrUnknown(move.from)) return ProfileInPlace.make({ userData, move })
  const occupancy = occupancyOf(userData)
  if (occupancy === 'occupied') return ProfileLegacyIgnored.make({ userData, move })
  try {
    try {
      moveInto(move, occupancy)
    } catch {
      stopFsmonitors(move.from)
      moveInto(move, occupancyOf(userData))
    }
    return ProfileMoved.make({ userData, move })
  } catch (error) {
    return notMoved(move, errorMessage(error))
  }
}

/**
 * Puts `profile` in place and returns what it decided; the caller then points `userData` at the
 * result's `userData` and sends the result's `move` to the Host. When `profile.legacy` exists and
 * `profile.userData` holds no profile, the earlier folder is moved to `profile.userData`, keeping
 * any worktree profiles already in its `profiles` folder. When the move fails, this launch uses the
 * earlier folder and a later launch tries again. While it works it holds `profile.lock`, waiting up
 * to 10 s for a simultaneous launch that holds it. Synchronous and never throws, so it can run at
 * module top level before `app.setPath`.
 */
export const settleProfile = (profile: Profile): ProfileSettled => {
  const { userData, legacy, lock } = profile
  const move = legacy === null ? null : { from: legacy, to: userData }
  const aside = `${userData}${ASIDE_SUFFIX}`
  if (lock === null) return ProfileInPlace.make({ userData, move: null })
  if (move !== null && !existsOrUnknown(move.from) && !existsOrUnknown(aside)) {
    return ProfileInPlace.make({ userData, move })
  }
  const lockFailure = acquireLock(lock)
  if (lockFailure !== null) {
    return move === null
      ? ProfileInPlace.make({ userData, move: null })
      : notMoved(move, lockFailure)
  }
  try {
    restoreAside(userData)
    if (basename(dirname(userData)) === PROFILES) restoreAside(dirname(dirname(userData)))
    if (move !== null) return settleMove(move)
    ensureFolder(userData)
    return ProfileInPlace.make({ userData, move: null })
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
