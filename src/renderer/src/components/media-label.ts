/** The accessible name of the media file at `path`: `alt` when it has text, else the file name. */
export const mediaLabel = (path: string, alt: string | undefined): string =>
  alt !== undefined && alt !== '' ? alt : (path.split(/[\\/]/).at(-1) ?? path)
