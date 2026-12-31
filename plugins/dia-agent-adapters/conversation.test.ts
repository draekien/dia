import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { PermissionMode, StartupPermissionMode } from './conversation'

describe('bypassPermissions', () => {
  it('is a permission mode a live pane can switch into', () => {
    expect(Schema.decodeUnknownSync(PermissionMode)('bypassPermissions')).toBe('bypassPermissions')
  })

  it('is a permission mode a pane can be created in', () => {
    expect(Schema.decodeUnknownSync(StartupPermissionMode)('bypassPermissions')).toBe(
      'bypassPermissions'
    )
  })
})
