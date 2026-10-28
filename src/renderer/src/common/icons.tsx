import type { ReactElement } from 'react'

/** Small inline icon set (stroke icons, 20×20) so the UI has no external assets. */
const paths: Record<string, string> = {
  settings:
    'M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M16.2 12.3l1.3 1-1.6 2.8-1.6-.6a6.5 6.5 0 0 1-1.7 1l-.3 1.7H9l-.3-1.7a6.5 6.5 0 0 1-1.7-1l-1.6.6-1.6-2.8 1.3-1a6.6 6.6 0 0 1 0-2l-1.3-1 1.6-2.8 1.6.6a6.5 6.5 0 0 1 1.7-1L9 2.3h3.2l.3 1.7a6.5 6.5 0 0 1 1.7 1l1.6-.6 1.6 2.8-1.3 1a6.6 6.6 0 0 1 0 2Z',
  chat: 'M4 4h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 14H9l-4 3v-3H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 4Z',
  lock: 'M6 9V6.5a4 4 0 0 1 8 0V9 M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z',
  unlock: 'M6 9V6.5a4 4 0 0 1 7.6-1.7 M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z',
  minimize: 'M4 10h12',
  close: 'M5 5l10 10 M15 5 5 15',
  pin: 'M8 3h4l-.5 5 3 3H5.5l3-3L8 3Z M10 11v6',
  sparkle: 'M10 2v4 M10 14v4 M2 10h4 M14 10h4 M4.3 4.3l2.8 2.8 M12.9 12.9l2.8 2.8 M4.3 15.7l2.8-2.8 M12.9 7.1l2.8-2.8'
}

export function Icon({ name, size = 18 }: { name: keyof typeof paths | string; size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] ?? paths.sparkle} />
    </svg>
  )
}
