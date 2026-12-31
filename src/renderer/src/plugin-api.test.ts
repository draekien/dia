// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

describe('plugin-api design-system components', () => {
  it('exports the registry components plugins draw with and the shared toast manager', async () => {
    const api: Record<string, unknown> = await import('./plugin-api')
    const exported = ['Button', 'Checkbox', 'Switch', 'Spinner', 'Chip', 'Toaster', 'toast']

    expect(exported.filter((name) => api[name] === undefined)).toEqual([])
  }, 20_000)

  it('no longer exports the shadcn button class helper', async () => {
    const api: Record<string, unknown> = await import('./plugin-api')

    expect(api.buttonVariants).toBeUndefined()
  }, 20_000)
})
