/** The program to start and its arguments, and the title a terminal running it is listed under. */
export interface ShellCommand {
  readonly file: string
  readonly args: ReadonlyArray<string>
  readonly title: string
}

/**
 * The program that runs `command` through the shell of `platform` (a terminal or a thread
 * script), or an interactive shell when `command` is undefined. Windows uses `powershell.exe`;
 * other platforms use `shell` (the `SHELL` environment variable) or `/bin/sh`.
 */
export const shellCommand = (
  platform: string,
  shell: string | undefined,
  command?: string
): ShellCommand => {
  if (platform === 'win32') {
    const args =
      command === undefined ? ['-NoLogo'] : ['-NoLogo', '-NoProfile', '-Command', command]
    return { file: 'powershell.exe', args, title: command ?? 'PowerShell' }
  }
  const file = shell || '/bin/sh'
  const args = command === undefined ? [] : ['-c', command]
  return { file, args, title: command ?? file.slice(file.lastIndexOf('/') + 1) }
}
