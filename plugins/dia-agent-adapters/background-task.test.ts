import { describe, expect, it } from '@effect/vitest'
import { Schema } from 'effect'
import { BackgroundTask } from './background-task'

describe('BackgroundTask', () => {
  it('reads a task stored before kind existed as other work', () => {
    const stored = { taskId: 'b1', description: 'Run the build' }

    expect(Schema.decodeUnknownSync(BackgroundTask)(stored)).toEqual({ ...stored, kind: 'other' })
  })
})
