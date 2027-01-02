import { describe, expect, it } from '@effect/vitest'
import { Schema } from 'effect'
import { Attachment, IssueAttachment, issueAttachmentText } from './attachment'

const issue = IssueAttachment.make({
  adapter: 'dia-github-issues',
  id: '412',
  key: '#412',
  title: 'Crash on resume',
  url: 'https://github.com/o/r/issues/412',
  labels: ['bug', 'windows'],
  body: 'Resuming after sleep throws ENOENT.',
  comments: [
    { author: 'alice', body: 'Reproduced on 0.1.1.', at: 1 },
    { author: 'bob', body: 'Fixed by moving the folder lookup.', at: 2 }
  ],
  truncated: false
})

describe('issueAttachmentText', () => {
  it('ends with a notice that the text was shortened when the snapshot is truncated', () => {
    const text = issueAttachmentText({ ...issue, truncated: true })

    expect(text.split('\n\n').at(-1)).toBe(
      '[The issue text above was shortened: the body or some comments were cut.]'
    )
  })

  it('has no notice when the snapshot is not truncated', () => {
    expect(issueAttachmentText(issue)).not.toContain('shortened')
  })

  it('writes the header, labels, body and each comment separated by blank lines', () => {
    expect(issueAttachmentText(issue)).toBe(
      [
        'Issue #412 Crash on resume https://github.com/o/r/issues/412\nLabels: bug, windows',
        'Resuming after sleep throws ENOENT.',
        'alice: Reproduced on 0.1.1.',
        'bob: Fixed by moving the folder lookup.'
      ].join('\n\n')
    )
  })

  it('leaves out the labels line when the issue has no labels', () => {
    expect(issueAttachmentText({ ...issue, labels: [], body: '', comments: [] })).toBe(
      'Issue #412 Crash on resume https://github.com/o/r/issues/412'
    )
  })

  it('leaves out an empty body without leaving a blank part', () => {
    expect(issueAttachmentText({ ...issue, body: '', comments: [] })).toBe(
      'Issue #412 Crash on resume https://github.com/o/r/issues/412\nLabels: bug, windows'
    )
  })
})

describe('Attachment', () => {
  it('decodes an issue attachment', () => {
    const encoded = Schema.encodeSync(Attachment)(issue)
    expect(Schema.decodeUnknownSync(Attachment)(encoded)).toEqual(issue)
  })

  it('still decodes a path attachment and a content attachment saved before issues existed', () => {
    expect(
      Schema.decodeUnknownSync(Attachment)({
        _tag: 'PathAttachment',
        path: 'F:/a.ts',
        kind: 'file'
      })
    ).toEqual({ _tag: 'PathAttachment', path: 'F:/a.ts', kind: 'file' })
    expect(
      Schema.decodeUnknownSync(Attachment)({
        _tag: 'ContentAttachment',
        name: 'a.png',
        mediaType: 'image/png',
        data: 'AAA'
      })
    ).toEqual({ _tag: 'ContentAttachment', name: 'a.png', mediaType: 'image/png', data: 'AAA' })
  })

  it('refuses an issue attachment without its truncated flag', () => {
    const { truncated: _omitted, ...withoutTruncated } = Schema.encodeSync(Attachment)(
      issue
    ) as Record<string, unknown>
    expect(() => Schema.decodeUnknownSync(Attachment)(withoutTruncated)).toThrow()
  })
})
