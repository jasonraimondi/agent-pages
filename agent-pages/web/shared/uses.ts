// Tells the server of a use that no other request shows.
import type { IN_BROWSER } from '../../src/telemetry/features.ts';

/** A request that hangs takes one of the few connections that the page has. */
const GIVE_UP_MS = 1_000;

let links = '';

/** Takes the links of the last answer. There are none while nothing is counted. */
export function followUses(res: Response) {
  links = res.headers.get('link') ?? '';
}

/** Nobody waits for it, and nobody hears of a failure. */
export function tellUse(feature: (typeof IN_BROWSER)[number]) {
  const href = links.match(new RegExp(`<([^>]+)>; rel="${feature}"`))?.[1];
  if (!href) return;
  const signal = AbortSignal.timeout(GIVE_UP_MS);
  fetch(href, { method: 'POST', keepalive: true, signal }).catch(() => {});
}
