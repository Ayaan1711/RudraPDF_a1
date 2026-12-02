/**
 * Theme catalogue.
 *
 * The colours themselves live in `themes.css`, one block per `data-theme` value
 * on the document element. A theme is named here so the picker can list it and
 * the applied theme can be remembered between visits.
 */

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  /** Browser chrome colour, kept in step with the theme background. */
  color: string;
  /** Swatches shown in the picker: background, accent, accent-2. */
  swatch: [string, string, string];
}

export const THEMES: Theme[] = [
  {
    id: 'midnight',
    name: 'Midnight',
    dark: true,
    color: '#070a0f',
    swatch: ['#070a0f', '#6c8cff', '#a78bfa'],
  },
  {
    id: 'graphite',
    name: 'Graphite',
    dark: true,
    color: '#0c0c0e',
    swatch: ['#0c0c0e', '#f59e0b', '#fbbf24'],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    dark: true,
    color: '#041119',
    swatch: ['#041119', '#22d3ee', '#38bdf8'],
  },
  {
    id: 'forest',
    name: 'Forest',
    dark: true,
    color: '#06130d',
    swatch: ['#06130d', '#34d399', '#a3e635'],
  },
  {
    id: 'dracula',
    name: 'Dracula',
    dark: true,
    color: '#1c1d2b',
    swatch: ['#1c1d2b', '#bd93f9', '#ff79c6'],
  },
  {
    id: 'nord',
    name: 'Nord',
    dark: true,
    color: '#242933',
    swatch: ['#242933', '#88c0d0', '#b48ead'],
  },
  {
    id: 'solarized',
    name: 'Solarized',
    dark: true,
    color: '#002b36',
    swatch: ['#002b36', '#268bd2', '#2aa198'],
  },
  {
    id: 'monokai',
    name: 'Monokai',
    dark: true,
    color: '#1b1d16',
    swatch: ['#1b1d16', '#a6e22e', '#fd971f'],
  },
  {
    id: 'rosewood',
    name: 'Rosewood',
    dark: true,
    color: '#150c10',
    swatch: ['#150c10', '#fb7185', '#f0abfc'],
  },
  {
    id: 'daylight',
    name: 'Daylight',
    dark: false,
    color: '#f1f4fa',
    swatch: ['#f1f4fa', '#2563eb', '#7c3aed'],
  },
  {
    id: 'paper',
    name: 'Paper',
    dark: false,
    color: '#f9f5ec',
    swatch: ['#f9f5ec', '#b45309', '#0f766e'],
  },
  {
    id: 'mint',
    name: 'Mint',
    dark: false,
    color: '#f0f7f4',
    swatch: ['#f0f7f4', '#0f766e', '#0369a1'],
  },
];

export const DEFAULT_THEME = THEMES[0].id;

const STORAGE_KEY = 'rudrapdf.theme';

const isTheme = (id: string | null): id is string =>
  !!id && THEMES.some((theme) => theme.id === id);

/** The remembered theme, or the default when storage is unavailable. */
export function loadTheme(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isTheme(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/**
 * Apply a theme to the document and remember it. The browser-chrome colour is
 * updated too, so a light theme does not keep a dark address bar.
 */
export function applyTheme(id: string): string {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme.color);
  try {
    localStorage.setItem(STORAGE_KEY, theme.id);
  } catch {
    /* A theme the browser will not remember is still applied for this visit. */
  }
  return theme.id;
}
