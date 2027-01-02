import { isAbsolutePath } from '@dia/plugin'
import { Schema } from 'effect'
import { Rpc } from 'effect/rpc'

/** An absolute local path as `isAbsolutePath` defines it; a relative or UNC path fails to decode. */
export const AbsolutePath = Schema.String.check(
  Schema.makeFilter((path: string) =>
    isAbsolutePath(path) ? undefined : 'expected an absolute local path'
  )
)

/**
 * The most bytes a text or image file may have; a larger one fails `ReadFile` with `FileTooLarge`.
 * A video file has no limit.
 */
export const MAX_FILE_SIZE = 50_000_000

/**
 * First part of a `ReadFile` stream: the file's `size` in bytes and whether it is `text`, an `image`
 * or a `video`.
 */
export const FileHeader = Schema.TaggedStruct('FileHeader', {
  size: Schema.Number,
  kind: Schema.Literals(['text', 'image', 'video'])
})

/** A part of a text file's content, as decoded text. */
export const FileText = Schema.TaggedStruct('FileText', { text: Schema.String })

/** One value of a `ReadFile` stream. */
export const FilePart = Schema.Union([FileHeader, FileText])

/** One value of a `ReadFile` stream, decoded. */
export type FilePart = typeof FilePart.Type

/** No file exists at the path. */
export class FileNotFound extends Schema.TaggedError<FileNotFound>()('FileNotFound', {}) {}

/** The path is a directory or another non-file. */
export class NotAFile extends Schema.TaggedError<NotAFile>()('NotAFile', {}) {}

/** The file's `size` in bytes exceeds {@link MAX_FILE_SIZE}. */
export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()('FileTooLarge', {
  size: Schema.Number
}) {}

/** The file's first chunk holds a NUL byte. */
export class FileIsBinary extends Schema.TaggedError<FileIsBinary>()('FileIsBinary', {}) {}

/** The file could not be read for another reason; `message` says why. */
export class FileUnreadable extends Schema.TaggedError<FileUnreadable>()('FileUnreadable', {
  message: Schema.String
}) {}

/** Every reason `ReadFile` fails. */
export const FileUnavailable = Schema.Union([
  FileNotFound,
  NotAFile,
  FileTooLarge,
  FileIsBinary,
  FileUnreadable
])

/** Every reason `ReadFile` fails, decoded. */
export type FileUnavailable = typeof FileUnavailable.Type

/**
 * Reads the file at `path`. The stream emits exactly one `FileHeader` first. For an image it then
 * ends: the renderer loads the image through `dia-media:`. For text it then emits `FileText` parts
 * whose texts, concatenated, are the file decoded as UTF-8 (invalid bytes become U+FFFD).
 * Text crosses the wire decoded, not as bytes, because bytes would need base64, which is about a
 * third larger.
 */
export const ReadFile = Rpc.make('ReadFile', {
  payload: { path: AbsolutePath },
  success: FilePart,
  error: FileUnavailable,
  stream: true
})
