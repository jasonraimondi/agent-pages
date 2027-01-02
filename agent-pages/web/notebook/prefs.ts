import type { Filter } from '../../src/notebook/vault.ts';

export const WINDOWS = {
  '30m': 0.5,
  '1h': 1,
  '3h': 3,
  '12h': 12,
  '24h': 24,
  '2d': 48,
  '3d': 72,
  '7d': 168,
  All: 0,
};
export type Prefs = {
  view: 'Flat' | 'Folders';
  sort: Filter['sort'];
  kind: 'MD' | 'All';
  window: keyof typeof WINDOWS;
  /** The open folders. */
  folders: string[];
};
export const CHOICES = {
  view: ['Flat', 'Folders'],
  sort: ['Updated', 'Name'],
  kind: ['MD', 'All'],
  window: Object.keys(WINDOWS) as (keyof typeof WINDOWS)[],
} as const;

const KEY = 'notebook';
const DEFAULTS: Prefs = { view: 'Flat', sort: 'Updated', kind: 'MD', window: '3h', folders: [] };

export function readPrefs(): Prefs {
  let saved: Record<string, unknown> = {};
  try {
    saved = Object(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {}
  const pick = <T extends string>(choices: readonly T[], value: unknown, other: T) =>
    choices.find((choice) => choice === value) ?? other;
  return {
    view: pick(CHOICES.view, saved.view, DEFAULTS.view),
    sort: pick(CHOICES.sort, saved.sort, DEFAULTS.sort),
    kind: pick(CHOICES.kind, saved.kind, DEFAULTS.kind),
    window: pick(CHOICES.window, saved.window, DEFAULTS.window),
    folders: Array.isArray(saved.folders)
      ? saved.folders.filter((path) => typeof path === 'string')
      : [],
  };
}

export function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
}
