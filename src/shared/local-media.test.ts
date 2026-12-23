import { describe, expect, it } from 'vitest'
import {
  isAbsolutePath,
  isImagePath,
  isVideoPath,
  localMediaPathOf,
  localMediaUrl,
  mediaMimeType,
  resolveLocalPath
} from './local-media'

describe('mediaMimeType', () => {
  it.each([
    ['C:/shots/a.png', 'image/png'],
    ['C:/shots/a.JPG', 'image/jpeg'],
    ['/tmp/a.jpeg', 'image/jpeg'],
    ['/tmp/a.gif', 'image/gif'],
    ['/tmp/a.webp', 'image/webp'],
    ['/tmp/a.Svg', 'image/svg+xml'],
    ['C:/test-results/video.webm', 'video/webm'],
    ['C:/test-results/video.MP4', 'video/mp4']
  ])('%s is served as %s', (path, expected) => {
    expect(mediaMimeType(path)).toBe(expected)
  })

  it.each([
    'C:/secrets.txt',
    'C:/report.pdf',
    'C:/notebook.ipynb',
    'C:/png',
    'C:/dir.png/file',
    'C:/.png',
    '/tmp/toString'
  ])('%s is neither an image nor a video', (path) => {
    expect(mediaMimeType(path)).toBeUndefined()
    expect(isImagePath(path)).toBe(false)
    expect(isVideoPath(path)).toBe(false)
  })
})

describe('isVideoPath', () => {
  it.each(['C:/a.webm', 'C:/a.mp4', '/tmp/a.WebM'])('%s is a video and not an image', (path) => {
    expect(isVideoPath(path)).toBe(true)
    expect(isImagePath(path)).toBe(false)
  })

  it.each(['C:/a.png', 'C:/a.mov', 'C:/a.mkv'])('%s is not a video', (path) => {
    expect(isVideoPath(path)).toBe(false)
  })
})

describe('isAbsolutePath', () => {
  it.each(['C:/x.png', 'c:\\x.png', '/home/user/x.png'])('%s is absolute', (path) => {
    expect(isAbsolutePath(path)).toBe(true)
  })

  it.each([
    '\\\\host\\share\\x.png',
    '//host/share/x.png',
    '/\\host\\share\\x.png',
    'x.png',
    'out/x.png',
    'C:x.png',
    ''
  ])('%s is not absolute', (path) => {
    expect(isAbsolutePath(path)).toBe(false)
  })
})

describe('resolveLocalPath', () => {
  it('joins a relative reference to the directory', () => {
    expect(resolveLocalPath('C:/repo', 'out/chart.png')).toBe('C:/repo/out/chart.png')
  })

  it('drops a leading ./ and a trailing directory separator when joining', () => {
    expect(resolveLocalPath('C:\\repo\\', './chart.png')).toBe('C:\\repo/chart.png')
  })

  it('returns an absolute reference unchanged', () => {
    expect(resolveLocalPath('C:/repo', 'D:/shots/a.png')).toBe('D:/shots/a.png')
  })

  it('returns undefined for a relative reference with no directory', () => {
    expect(resolveLocalPath('', 'chart.png')).toBeUndefined()
  })

  it('decodes a file URL with a drive letter', () => {
    expect(resolveLocalPath('', 'file:///C:/My%20Files/x.png')).toBe('C:/My Files/x.png')
  })

  it('decodes a POSIX file URL and a localhost file URL', () => {
    expect(resolveLocalPath('', 'file:///home/a/x.png')).toBe('/home/a/x.png')
    expect(resolveLocalPath('', 'file://localhost/home/a/x.png')).toBe('/home/a/x.png')
  })

  it.each(['file://host/share/x.png', '\\\\host\\share\\x.png', '//host/share/x.png'])(
    'refuses the network share %s',
    (reference) => {
      expect(resolveLocalPath('C:/repo', reference)).toBeUndefined()
    }
  )

  it('refuses a relative reference inside a network-share directory', () => {
    expect(resolveLocalPath('\\\\host\\share', 'x.png')).toBeUndefined()
  })

  it('refuses a file: URL whose path is not valid percent-encoding', () => {
    expect(resolveLocalPath('C:/repo', 'file:///C:/bad%E0.png')).toBeUndefined()
  })

  it.each(['data:image/png;base64,AAAA', 'javascript:alert(1)', 'mailto:a@b.c'])(
    'refuses the URL %s',
    (reference) => {
      expect(resolveLocalPath('C:/repo', reference)).toBeUndefined()
    }
  )
})

describe('localMediaUrl and localMediaPathOf', () => {
  it.each([
    'C:/My Files/a b.png',
    'C:/odd#name%20x.png',
    '/home/a/ü.webp',
    'C:\\back\\slash.jpg',
    'C:/runs/video.webm'
  ])('round-trips %s', (path) => {
    expect(localMediaPathOf(localMediaUrl(path))).toBe(path)
  })

  it('builds a dia-media URL', () => {
    expect(localMediaUrl('C:/a.png')).toBe('dia-media://file/?path=C%3A%2Fa.png')
  })

  it.each([
    ['a path that is not media', localMediaUrl('C:/secrets.txt')],
    ['a relative path', localMediaUrl('out/a.png')],
    ['a network share', localMediaUrl('\\\\host\\share\\a.png')],
    ['another scheme', 'https://file/?path=C%3A%2Fa.png'],
    ['another host', 'dia-media://other/?path=C%3A%2Fa.png'],
    ['no path', 'dia-media://file/'],
    ['a second query parameter', 'dia-media://file/?path=C%3A%2Fa.png&x=1'],
    ['a path that is not valid percent-encoding', 'dia-media://file/?path=C%3A%2Fbad%E0.png'],
    ['not a URL', 'C:/a.png']
  ])('names no path for %s', (_, url) => {
    expect(localMediaPathOf(url)).toBeUndefined()
  })
})
