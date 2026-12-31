import { ServiceKey } from '@dia/plugin'
import { Predicate } from 'effect'
import type { ComponentType } from 'react'

/**
 * Props of the video player. `path` is the absolute path of a video file on the user's disk. `alt`
 * names the player to assistive technology; without one the file name does. `size` is `inline`, at
 * most 480 px wide, or `panel`, as wide as its container.
 */
export interface VideoProps {
  readonly path: string
  readonly alt?: string
  readonly size: 'inline' | 'panel'
}

/** What dia draws a local video with. */
export interface VideoUi {
  /** A player for the file at `path`; every element it draws is phrasing content. */
  readonly Video: ComponentType<VideoProps>
}

/**
 * The video player, which the `dia-video` plugin provides. Read it with `useProvided(VideoKey)`; it
 * is `undefined` while no plugin provides it, so a reader draws a link to the file then.
 */
export const VideoKey = ServiceKey.make(
  'video',
  (value): value is VideoUi => Predicate.isObject(value) && Predicate.isFunction(value.Video)
)
