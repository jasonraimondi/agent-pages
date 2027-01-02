import { createElement } from 'react';
import { render } from '../shared/render.tsx';
import { followUses } from '../shared/uses.ts';
import { rootUrl } from './root.ts';
import { announce } from './clipboard.ts';
import { drag, wireTenants } from './drag.ts';
import { tenantKeyOf, type Tenant, type PageTab } from './tenant.ts';
import { Header, type HeaderProps } from './Header.tsx';
import { Circles } from './Circles.tsx';
import { followScheme } from '../../settings.mjs';
followScheme();

type ReorderLink = { href: string; method: 'POST' } | null;
const reorderLinkFrom = (res: Response): ReorderLink => {
  const href = res.headers.get('link')?.match(/<([^>]+)>;\s*rel="reorder"/)?.[1];
  return href ? { href, method: 'POST' } : null;
};

let latestTenants: Tenant[] = [];
let reorderLink: ReorderLink = null;
let pendingTenants: Tenant[] | null = null;
let pendingReorderLink: ReorderLink = null;
let optimisticKeys: string[] | null = null;
let orderGen = 0;
let refreshSeq = 0;
let sawRefreshWhileSaving = false;
let queuedOrder: string[] | null = null;
let inFlightOrder: string[] | null = null;
let inFlight = false;
const isSaving = () => inFlight || queuedOrder !== null;
const currentKeys = () => optimisticKeys ?? latestTenants.map(tenantKeyOf);

function moveItem(list: Tenant[], from: number, to: number) {
  if (from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function applyLocalOrder(tenants: Tenant[], keys: string[] | null) {
  if (!keys) return tenants;
  const rank = new Map(keys.map((k, i) => [k, i]));
  return [...tenants].sort((a, b) => {
    const ra = rank.get(tenantKeyOf(a));
    const rb = rank.get(tenantKeyOf(b));
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

function drawTenants() {
  const tenants = latestTenants;
  const nav = document.getElementById('tenants');

  if (!nav) return;
  wireTenants(nav, {
    canReorder: () => Boolean(reorderLink && latestTenants.length > 1),
    tenants: () => latestTenants,
    redraw: drawTenants,
    restore,
    commitReorder,
  });
  const first = !nav.hasChildNodes();
  const canReorder = Boolean(reorderLink && tenants.length > 1);
  const shownList = drag?.active ? moveItem(tenants, drag.fromIndex, drag.toIndex) : tenants;
  nav.toggleAttribute('data-reorder', canReorder);
  nav.toggleAttribute('data-dragging', Boolean(drag?.active));
  render(
    createElement(Circles, {
      tenants: shownList,
      canReorder,
      draggedKey: drag?.active ? drag.key : null,
    }),
    nav,
  );
  const current = nav.querySelector<HTMLElement>('[aria-current]');
  if (first && current)
    nav.scrollTo(
      current.offsetLeft - nav.clientWidth / 2,
      current.offsetTop - nav.clientHeight / 2,
    );
}

function restore(active: boolean) {
  if (!active && !pendingTenants) return;
  const next = pendingTenants ?? latestTenants;
  if (pendingTenants) reorderLink = pendingReorderLink;
  pendingTenants = null;
  pendingReorderLink = null;
  latestTenants = applyLocalOrder(next, optimisticKeys);
  drawTenants();
}

async function flushOrder() {
  inFlight = true;
  let ok = true;
  try {
    while (queuedOrder) {
      const link = reorderLink;
      const next = queuedOrder;
      queuedOrder = null;
      if (!link) break;
      inFlightOrder = next;
      try {
        const res = await fetch(link.href, {
          method: link.method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ order: next }),
          keepalive: true,
        });
        ok = res.ok;
      } catch {
        ok = false;
      } finally {
        inFlightOrder = null;
      }
    }
  } finally {
    inFlight = false;
  }
  const resync = !ok || sawRefreshWhileSaving;
  sawRefreshWhileSaving = false;
  optimisticKeys = null;
  if (resync) {
    await refreshPages();
  } else if (pendingTenants && !drag) {
    const next = pendingTenants;
    reorderLink = pendingReorderLink;
    pendingTenants = null;
    pendingReorderLink = null;
    latestTenants = next;
    drawTenants();
  }
}

function commitReorder(from: number, to: number, { refocusKey }: { refocusKey?: string } = {}) {
  const link = reorderLink;
  if (!link) return;
  const moved = latestTenants[from];
  const reordered = moveItem(latestTenants, from, to);
  const order = reordered.map(tenantKeyOf);
  orderGen += 1;
  optimisticKeys = order;
  latestTenants = reordered;
  pendingTenants = null;
  pendingReorderLink = null;
  drawTenants();
  if (refocusKey) {
    const el = document
      .getElementById('tenants')
      ?.querySelector<HTMLElement>(`a[data-tenant="${CSS.escape(refocusKey)}"]`);
    if (el && document.activeElement !== el) el.focus();
  }
  announce(`Moved ${moved.name} to position ${to + 1} of ${reordered.length}`);

  queuedOrder = order;
  if (!inFlight) void flushOrder();
}

addEventListener('pagehide', () => {
  const pending = queuedOrder ?? inFlightOrder;
  if (pending && reorderLink) {
    navigator.sendBeacon(
      reorderLink.href,
      new Blob([JSON.stringify({ order: pending })], { type: 'application/json' }),
    );
    queuedOrder = null;
    inFlightOrder = null;
  }
});

function showTenants(tenants: Tenant[], nextReorderLink: ReorderLink, keepOrder = false) {
  const next = keepOrder ? applyLocalOrder(tenants, currentKeys()) : tenants;
  if (drag) {
    pendingTenants = next;
    pendingReorderLink = nextReorderLink;
    return;
  }
  reorderLink = nextReorderLink;
  latestTenants = next;
  drawTenants();
}

// What the header shows: the tenant and the pages that the server listed last.
let shown: HeaderProps = { tenant: { name: '' }, pages: [] };

/** Draws the header of the sidebar, on every page the same. */
export function drawHeader() {
  const header = document.querySelector('#page-header');
  if (!header) return;
  render(createElement(Header, shown), header);
}

export async function refreshPages() {
  const seq = ++refreshSeq;
  const genAtStart = orderGen;
  const savingAtStart = isSaving();
  if (savingAtStart) sawRefreshWhileSaving = true;
  let pagesRes;
  let tenantsRes;
  try {
    [pagesRes, tenantsRes] = await Promise.all(
      ['api/pages', 'api/tenants'].map((path) => fetch(new URL(path, rootUrl))),
    );
  } catch {
    return;
  }
  if (!pagesRes.ok || !tenantsRes.ok) return;
  let pages: PageTab[];
  let tenants: Tenant[];
  try {
    [pages, tenants] = await Promise.all([pagesRes.json(), tenantsRes.json()]);
  } catch {
    return;
  }
  if (seq !== refreshSeq) return;
  followUses(pagesRes);
  if (isSaving()) sawRefreshWhileSaving = true;
  const keepOrder = savingAtStart || isSaving() || genAtStart !== orderGen;
  // The grill page is at the root, which every other address starts with too.
  const root = new URL('.', rootUrl).pathname;
  const current = pages.find(({ href }) =>
    href === root ? location.pathname === root : location.pathname.startsWith(href),
  );
  showTenants(tenants, reorderLinkFrom(tenantsRes), keepOrder);
  shown = {
    tenant: tenants.find((t) => t.current) ?? { name: '' },
    pages,
    current,
  };
  drawHeader();
}
