import { createElement } from 'react';
import type { Alert } from '../../attention.ts';
import type { Link } from '../../server.ts';
import { Banner, headline, nameOf } from './Banner.tsx';
import { rootUrl } from './root.ts';
// The banner that says which agents of the tenant cannot go on without the user, and a notification for each one of any tenant.
import { render } from '../shared/render.tsx';
import { announce } from './clipboard.ts';
import { hasAnchoring, seenNow } from '../shared/place.ts';
import { notifyOnce } from '../shared/notifications.ts';

const TICK_MS = 30_000;

export type Blocked = Omit<Alert, 'pane' | 'tenant'> & {
  isHere: boolean;
  isLocating: boolean;
  address?: string;
  tenantName: string | null;
  tenantHref: string | null;
  links: { focus?: Link };
};
const host = document.getElementById('attention');

let alerts: Blocked[] = [];
let known = new Set<string>();
let told = new Set<string>();
let asked = 0;
let drawn = false;

function draw() {
  if (!host) return;
  host.hidden = alerts.length === 0;
  render(createElement(Banner, { alerts }), host);
}

/**
 * Keeps the field the user types in, or else the text he reads, where it is while `change` alters the page above it.
 * A browser with scroll anchoring does the same, but not for a page at its very top. There the first draw may push the
 * page down, because the user has not begun to read and the banner would cover the title.
 */
function holdPlace(change: () => void) {
  const field = document.activeElement?.closest('textarea, input');
  const seen = field ?? (scrollY > 0 || drawn ? seenNow() : null);
  const top = seen?.getBoundingClientRect().top;
  const anchored = scrollY > 0 && hasAnchoring();
  change();
  if (seen?.isConnected && top !== undefined && !anchored)
    scrollBy({ top: seen.getBoundingClientRect().top - top, behavior: 'instant' });
}

/** It leaves out the command, which can hold a secret, because the system keeps and shows notifications elsewhere. */
const notify = (alert: Blocked) =>
  notifyOnce(alert.id, headline(alert), {
    body: alert.tenantName ? `${nameOf(alert)} in ${alert.tenantName}` : nameOf(alert),
    tag: alert.id,
  });

export async function refreshAttention() {
  const mine = ++asked;
  let next: Blocked[];
  try {
    const res = await fetch(new URL('api/attention', rootUrl));
    if (!res.ok) return;
    next = await res.json();
  } catch {
    return;
  }
  if (mine !== asked) return;
  const shown = next.filter((a) => a.isHere);
  const nothing = !shown.length && !alerts.length;
  alerts = shown;
  if (!nothing) holdPlace(draw);
  drawn = true;
  const news = shown.filter((a) => !known.has(a.id));
  known = new Set(shown.map((a) => a.id));
  if (news.length) announce(news.map((a) => `${headline(a)}: ${nameOf(a)}`).join('. '));
  // A notification cannot get the name of the repository later, as the banner does.
  const ready = next.filter((a) => !a.isLocating);
  ready.filter((a) => !told.has(a.id)).forEach(notify);
  told = new Set(ready.map((a) => a.id));
}

// What sticks to the top of the page has to stop below the banner.
if (host)
  new ResizeObserver(() => {
    const height = getComputedStyle(host).position === 'sticky' ? host.offsetHeight : 0;
    document.documentElement.style.setProperty('--attention-h', `${height}px`);
  }).observe(host);

setInterval(() => {
  if (!document.hidden && alerts.length) draw();
}, TICK_MS);
