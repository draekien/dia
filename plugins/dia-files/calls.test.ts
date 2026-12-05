import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { AbsolutePath } from './calls'

const decodes = (path: string): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(AbsolutePath)(path))

describe('AbsolutePath', () => {
  it.each(['F:/Dev/dia/src/a.ts', 'F:\\Dev\\dia\\src\\a.ts', '/home/user/a.ts'])(
    'accepts the absolute local path %s',
    (path) => {
      expect(decodes(path)).toBe(true)
    }
  )

  it.each(['src/a.ts', './a.ts', '\\\\host\\share\\a.ts', '//host/share/a.ts'])(
    'refuses %s, which is relative or a network share',
    (path) => {
      expect(decodes(path)).toBe(false)
    }
  )
})
