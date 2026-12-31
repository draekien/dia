import type { HostPluginContext as SharedHostPluginContext } from '@shared/plugin/api'
import type {
  PluginDescription,
  PluginInfo,
  PluginManifestUnreadable,
  PluginNotFound,
  PluginOverrideResult
} from '@shared/plugin/manifest'
import type { Effect } from 'effect'

/** What a plugin's host entry can read about, and do to, the plugins the Host knows. */
export interface PluginControl {
  /** Every plugin the Host knows, as Settings › Plugins lists them. */
  readonly list: Effect.Effect<ReadonlyArray<PluginInfo>>
  /**
   * `name`'s info with the manifest fields an author reads, read from its folder's `plugin.json`,
   * so a plugin that failed to load or never loaded can be inspected. Inspecting a plugin that
   * never loaded makes its `exports` importable by other plugins. Fails with `PluginNotFound` for
   * a name the Host does not know and `PluginManifestUnreadable` when `plugin.json` cannot be read
   * or decoded.
   */
  readonly inspect: (
    name: string
  ) => Effect.Effect<PluginDescription, PluginNotFound | PluginManifestUnreadable>
  /**
   * Points `name` at source folder `directory` without loading it, as `plugin_override` does
   * before its reload. Call `reload` afterwards to run that folder's code.
   */
  readonly setOverride: (name: string, directory: string) => Effect.Effect<PluginOverrideResult>
  /**
   * Removes the source override of `name` without loading it, as `plugin_clear_override` does
   * before its reload. Call `reload` afterwards to load the bundled copy.
   */
  readonly clearOverride: (name: string) => Effect.Effect<PluginOverrideResult>
  /**
   * Reloads `name` in a kernel fiber the caller's interruption does not stop, and returns its
   * info after the reload. A failed reload keeps the previous version and reports it in `status`.
   * Reloading the caller's own plugin closes the caller's scope; fork that reload and do not wait.
   */
  readonly reload: (name: string) => Effect.Effect<PluginInfo>
}

/**
 * The context a plugin's `host` entry receives: the shared context (see `@shared/plugin/api`)
 * plus `plugins`, the {@link PluginControl}.
 */
export interface HostPluginContext extends SharedHostPluginContext {
  readonly plugins: PluginControl
}
