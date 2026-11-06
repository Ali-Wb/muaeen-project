/** A small set of 16px outline icons (1.5px stroke) drawn for this app; decorative unless labelled by their control. */
const PATHS = {
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  close: 'M4 4l8 8M12 4l-8 8',
  eye: 'M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4z',
  eyeOff: 'M2 2l12 12M6.6 6.6a2 2 0 002.8 2.8M4.2 4.7C2.5 5.9 1.5 8 1.5 8s2.4 4.5 6.5 4.5c1.4 0 2.6-.5 3.6-1.2M7 3.6c.3 0 .7-.1 1-.1 4.1 0 6.5 4.5 6.5 4.5s-.5 1-1.5 2.1',
  book: 'M3 2.5h7.5a2 2 0 012 2v9H5a2 2 0 01-2-2v-9zM3 11.5a2 2 0 012-2h7.5',
  info: 'M8 14.5a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM8 7.5v4M8 5v.01',
  alert: 'M8 1.8l6.7 11.7H1.3L8 1.8zM8 6.5v3.2M8 11.6v.01',
  check: 'M3 8.5l3 3 7-7',
  logout: 'M6 2.5H3.5v11H6M10.5 5l3 3-3 3M13.5 8H6.5',
  chevron: 'M4 6l4 4 4-4',
  back: 'M10 3.5L5.5 8l4.5 4.5',
  external: 'M9.5 2.5h4v4M13.5 2.5l-6 6M12 9.5v4H2.5V4h4',
  download: 'M8 2.5v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11',
  play: 'M5 3.5v9l7.5-4.5L5 3.5z',
  search: 'M7 12.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM14.5 14.5l-3.6-3.6',
  plus: 'M8 3v10M3 8h10',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  text: 'M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h6',
  chat: 'M2.5 3h11v7.5h-6L4 13.5v-3H2.5V3z',
  sliders: 'M2.5 4.5h11M2.5 11.5h11M6 3v3M10 10v3',
  send: 'M14 2L7 9M14 2l-4.5 12L7 9 2 6.5 14 2z',
  pen: 'M10.5 2.5l3 3L6 13H3v-3l7.5-7.5z',
  user: 'M8 8a2.75 2.75 0 100-5.5A2.75 2.75 0 008 8zM2.75 13.5a5.25 5.25 0 0110.5 0',
  calendar: 'M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2.5v3M10.5 2.5v3',
  flag: 'M3.5 14V2.5M3.5 3h8l-1.5 3 1.5 3h-8',
  mic: 'M8 10.5a2.5 2.5 0 002.5-2.5V4a2.5 2.5 0 00-5 0v4A2.5 2.5 0 008 10.5zM3.5 7.5a4.5 4.5 0 009 0M8 12v2.5',
  stop: 'M4 4h8v8H4z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  replay: 'M3 8a5 5 0 105-5H5.5M7 1.5L5.5 3 7 4.5',
} as const;

export type IconName = keyof typeof PATHS;

/** Icons that point along the reading direction; they are mirrored in Arabic (FR-7, NFR-19). */
const DIRECTIONAL = new Set<IconName>(['back', 'send', 'logout']);

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className={DIRECTIONAL.has(name) ? 'icon icon-directional' : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Google's "G" mark, required on a Google sign-in button. */
export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
