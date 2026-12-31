import { describe, expect, it } from 'vitest'
import { toolImage } from './tool'

describe('toolImage', () => {
  it('holds the bytes as standard base64 with the given format', () => {
    expect(toolImage(Uint8Array.of(1, 2, 3), 'image/jpeg')).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: 'AQID'
    })
  })
})
