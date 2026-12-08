/**
 * Maps every `@dia-plugin/<name>/<file>` export of the plugins dia ships to a function that imports
 * it. Served by `diaPluginExportLoaders` (`vite/plugin-exports.ts`).
 */
declare module 'virtual:dia-plugin-exports' {
  const loaders: Readonly<Record<string, () => Promise<unknown>>>
  export default loaders
}
