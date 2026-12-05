import { describe, expect, it } from 'vitest'
import { toolResultImagePaths } from './tool-result-images'

const image = { type: 'image' }
const text = (value: string) => ({ type: 'text', text: value })

describe('toolResultImagePaths', () => {
  it('names the file a Read returned as an image', () => {
    expect(toolResultImagePaths('Read', { file_path: 'C:/shots/login.png' }, [image])).toEqual([
      'C:/shots/login.png'
    ])
  })

  it('names nothing for a Read of a PDF that returned page images', () => {
    expect(toolResultImagePaths('Read', { file_path: 'C:/docs/spec.pdf' }, [image, image])).toEqual(
      []
    )
  })

  it('names nothing for a Read that returned text only', () => {
    expect(
      toolResultImagePaths('Read', { file_path: 'C:/shots/login.png' }, [text('binary')])
    ).toEqual([])
  })

  it('names nothing for a Read whose input has no file_path string', () => {
    expect(toolResultImagePaths('Read', { file_path: 7 }, [image])).toEqual([])
  })

  it('names each source path an MCP image result states', () => {
    const content = [
      image,
      text('[Image: source: C:/Temp/one.png]'),
      image,
      text('[Image: source: /tmp/two.webp]')
    ]

    expect(toolResultImagePaths('mcp__shots__take', {}, content)).toEqual([
      'C:/Temp/one.png',
      '/tmp/two.webp'
    ])
  })

  it('names a source an MCP image result states twice once', () => {
    const content = [
      image,
      text('[Image: source: C:/Temp/one.png]'),
      image,
      text('[Image: source: C:/Temp/one.png]')
    ]

    expect(toolResultImagePaths('mcp__shots__take', {}, content)).toEqual(['C:/Temp/one.png'])
  })

  it('names nothing for an MCP image result that states no source', () => {
    expect(toolResultImagePaths('mcp__shots__take', {}, [image, text('done')])).toEqual([])
  })

  it('ignores a stated source when the result holds no image block', () => {
    expect(
      toolResultImagePaths('mcp__shots__take', {}, [text('[Image: source: C:/Temp/one.png]')])
    ).toEqual([])
  })

  it('drops a stated source that is not an image file', () => {
    expect(
      toolResultImagePaths('mcp__shots__take', {}, [image, text('[Image: source: C:/a.txt]')])
    ).toEqual([])
  })

  it('drops a stated source that is not an absolute path', () => {
    expect(
      toolResultImagePaths('mcp__shots__take', {}, [image, text('[Image: source: shots/a.png]')])
    ).toEqual([])
  })

  it('names nothing for a Read whose file_path is relative', () => {
    expect(toolResultImagePaths('Read', { file_path: 'shots/login.png' }, [image])).toEqual([])
  })

  it.each([
    ['a string', 'plain output'],
    ['no content', undefined]
  ])('names nothing for %s', (_, content) => {
    expect(toolResultImagePaths('Read', { file_path: 'C:/a.png' }, content)).toEqual([])
  })
})
