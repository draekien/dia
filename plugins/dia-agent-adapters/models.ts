import type { AdapterStatus } from './adapter-status'

export {
  AdapterHealth,
  AdapterStatus,
  AdapterStatusSnapshot,
  HealthError,
  HealthNotChecked,
  HealthNotInstalled,
  HealthNotSignedIn,
  HealthReady,
  HealthUnknown
} from './adapter-status'
export * from './legacy-adapter'
export * from './model'
export * from './model-preferences'
export * as ModelPreferences from './model-preferences'
export {
  CREATE_PERMISSION_MODE_OPTIONS,
  disabledPermissionModesFor,
  offeredPermissionModes,
  PERMISSION_MODE_OPTIONS,
  type PermissionModeOption,
  permissionModeLabel
} from './permission-modes'
export { fitThinkingLevel, thinkingLevelLabel, thinkingLevelsFor } from './thinking-levels'

/**
 * Why agents cannot start with the install in `status`, or `undefined` when nothing blocks them
 * (including while no status is known or no check has finished).
 */
export const installProblem = (status: AdapterStatus | undefined): string | undefined => {
  const health = status?.health
  switch (health?._tag) {
    case 'HealthNotInstalled':
      return 'Claude Code is not installed.'
    case 'HealthNotSignedIn':
      return 'Claude Code is not signed in. Run `claude auth login` and try again.'
    case 'HealthError':
      return health.installPath !== undefined && health.version === undefined
        ? health.message
        : undefined
    default:
      return undefined
  }
}
