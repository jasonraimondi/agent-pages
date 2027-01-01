import { drawer } from '../shell/drawer.ts';
import { drawHeader } from '../shell/navigation.ts';
import { newKey } from '../shared/requests.ts';
import { rememberPlace } from '../shared/place.ts';

export const $ = (selector: string, root: ParentNode = document) =>
  root.querySelector<HTMLElement>(selector);

// Counts views asked for and saves confirmed, to tell which came first.
export let clock = 0;

// Tells this page's own saves from those of another page.
export const PAGE = newKey();

export const deskChannel = location.pathname.match(/\/ea\/([^/]+)\//)?.[1] ?? '';

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function tick() {
  return ++clock;
}
export let draw: () => void;
export let returnToPlace: ReturnType<typeof rememberPlace>;
export let menu: ReturnType<typeof drawer>;
export function prepare(redraw: () => void) {
  draw = redraw;
}
export function openDesk() {
  drawHeader();
  returnToPlace = rememberPlace();
  menu = drawer($('#drawer-toggle')!, $('#drawer')!);
  draw();
}

// Preserves per-workstream `<details>` open state while only the active workstream is mounted.
export const openFolds = new Set<string>();
