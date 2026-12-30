import { createCn } from 'cn/config'

/**
 * Joins class names and resolves Tailwind conflicts, knowing the design system's custom radius,
 * spacing, text, shadow, ease, container, duration and z tokens. Use it in the design-system
 * components.
 */
export const cn = createCn({
  extend: {
    theme: {
      radius: ['2xl', '3xl', '4xl', 'checkbox', 'lg', 'md', 'panel', 'sm', 'xl'],
      spacing: [
        'hit-coarse',
        'hit-coarse-gap',
        'hit-min',
        'hit-outset',
        'list-fact-max',
        'list-fact-min',
        'list-id-max',
        'list-id-min',
        'list-name-max',
        'list-name-min',
        'page',
        'peek',
        'related',
        'row',
        'row-compact',
        'row-inset',
        'row-spacious',
        'run',
        'section'
      ],
      text: ['body', 'display', 'label', 'micro', 'title'],
      shadow: ['popover'],
      ease: ['in-out', 'out'],
      container: ['abbreviate', 'bar-abbreviate', 'card-abbreviate', 'card-hide', 'hide', 'stack']
    },
    classGroups: {
      duration: [
        {
          duration: ['disk', 'hold', 'progress', 'quick', 'streak']
        }
      ],
      delay: [
        {
          delay: ['trail']
        }
      ],
      z: [
        {
          z: ['popover', 'raised', 'toast', 'tooltip']
        }
      ]
    }
  }
})
