import { hueOf, initials, tenantKeyOf, type Tenant } from './tenant.ts';

type Drag = {
  key: string;
  tenant: Tenant;
  fromIndex: number;
  toIndex: number;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  vertical: boolean;
  slotCenters: number[];
  startScroll: number;
  active: boolean;
  ghost: HTMLElement | null;
  holdTimer?: number;
};
const DRAG_THRESHOLD = 6;
const TOUCH_HOLD_MS = 260;
export let drag: Drag | null = null;
let suppressClick = false;
let suppressTimer: number | undefined;
let wiredNav: HTMLElement | null = null;
function createGhost(tenant: Tenant, x: number, y: number) {
  const ghost = document.createElement('div');
  ghost.id = 'tenant-drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  const circle = document.createElement('span');
  circle.className = 'circle';
  circle.style.setProperty('--chroma-hue', hueOf(tenantKeyOf(tenant)));
  circle.textContent = initials(tenant.name);
  ghost.append(circle);
  if (tenant.waiting > 0) {
    const badge = document.createElement('span');
    badge.className = 'n';
    badge.textContent = String(tenant.waiting);
    ghost.append(badge);
  }
  document.body.append(ghost);
  return ghost;
}

type Handlers = {
  canReorder: () => boolean;
  tenants: () => Tenant[];
  redraw: () => void;
  restore: (active: boolean) => void;
  commitReorder: (from: number, to: number, options?: { refocusKey?: string }) => void;
};
export function wireTenants(
  nav: HTMLElement,
  { canReorder, tenants, redraw, restore, commitReorder }: Handlers,
) {
  if (wiredNav === nav) return;
  wiredNav = nav;

  function startSuppressTimer() {
    clearTimeout(suppressTimer);
    suppressTimer = window.setTimeout(() => {
      suppressClick = false;
    }, 400);
  }

  function activateDrag(x: number, y: number) {
    if (!drag || drag.active) return;
    clearTimeout(drag.holdTimer);
    drag.holdTimer = undefined;
    drag.active = true;
    document.documentElement.classList.add('tenant-dragging');
    try {
      nav.setPointerCapture(drag.pointerId);
    } catch {}
    drag.ghost = createGhost(drag.tenant, x, y);
    redraw();
  }

  function onTouchMove(e: TouchEvent) {
    if (drag?.active && e.cancelable) e.preventDefault();
  }

  function endDrag(cancel: boolean, { waitForRelease = false } = {}) {
    if (!drag) return;
    const finished = drag;
    drag = null;
    clearTimeout(finished.holdTimer);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('keydown', onDragKeyDown);
    finished.ghost?.remove();
    document.documentElement.classList.remove('tenant-dragging');
    try {
      nav.releasePointerCapture(finished.pointerId);
    } catch {}
    if (!finished.active) {
      restore(false);
      return;
    }

    suppressClick = true;
    clearTimeout(suppressTimer);
    if (waitForRelease) {
      const onRelease = (e: PointerEvent) => {
        if (e.pointerId !== finished.pointerId) return;
        window.removeEventListener('pointerup', onRelease, true);
        window.removeEventListener('pointercancel', onRelease, true);
        startSuppressTimer();
      };
      window.addEventListener('pointerup', onRelease, true);
      window.addEventListener('pointercancel', onRelease, true);
    } else {
      startSuppressTimer();
    }

    if (!cancel && finished.toIndex !== finished.fromIndex) {
      commitReorder(finished.fromIndex, finished.toIndex);
    } else {
      restore(true);
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.active) {
      if (drag.pointerType === 'touch') {
        // Moving before the long-press fires cancels drag so native touch scrolling stays smooth.
        if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) endDrag(true);
        return;
      }
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      activateDrag(e.clientX, e.clientY);
    }
    if (e.cancelable) e.preventDefault();
    if (drag.ghost) {
      drag.ghost.style.left = `${e.clientX}px`;
      drag.ghost.style.top = `${e.clientY}px`;
    }
    const box = nav.getBoundingClientRect();
    const edge = 24;
    if (drag.vertical && nav.scrollHeight > nav.clientHeight) {
      if (e.clientY < box.top + edge) nav.scrollTop -= 8;
      else if (e.clientY > box.bottom - edge) nav.scrollTop += 8;
    } else if (!drag.vertical && nav.scrollWidth > nav.clientWidth) {
      if (e.clientX < box.left + edge) nav.scrollLeft -= 8;
      else if (e.clientX > box.right - edge) nav.scrollLeft += 8;
    }
    const scrollNow = drag.vertical ? nav.scrollTop : nav.scrollLeft;
    const pos = (drag.vertical ? e.clientY : e.clientX) + (scrollNow - drag.startScroll);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < drag.slotCenters.length; i += 1) {
      const dist = Math.abs(pos - drag.slotCenters[i]);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    if (best !== drag.toIndex) {
      drag.toIndex = best;
      redraw();
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(false);
  }

  function onPointerCancel(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(true);
  }

  function onDragKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && drag?.active) {
      e.preventDefault();
      endDrag(true, { waitForRelease: true });
    }
  }

  nav.addEventListener(
    'click',
    (e) => {
      if (!suppressClick) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
      clearTimeout(suppressTimer);
    },
    true,
  );

  nav.addEventListener('dragstart', (e) => {
    if (
      nav.hasAttribute('data-reorder') &&
      e.target instanceof Element &&
      e.target.closest<HTMLAnchorElement>('a[data-tenant]')
    )
      e.preventDefault();
  });

  nav.addEventListener('pointerdown', (e) => {
    suppressClick = false;
    clearTimeout(suppressTimer);
    if (drag) return;
    if (!e.isPrimary || (e.pointerType !== 'touch' && e.button !== 0)) return;
    if (!canReorder()) return;
    const anchor =
      e.target instanceof Element && e.target.closest<HTMLAnchorElement>('a[data-tenant]');
    if (!anchor || !nav.contains(anchor)) return;
    const key = anchor.dataset.tenant;
    if (!key) return;
    const fromIndex = tenants().findIndex((t) => tenantKeyOf(t) === key);
    if (fromIndex < 0) return;

    const vertical = getComputedStyle(nav).flexDirection === 'column';
    const anchors = [...nav.querySelectorAll('a[data-tenant]')];
    const slotCenters = anchors.map((a) => {
      const r = a.getBoundingClientRect();
      return vertical ? r.top + r.height / 2 : r.left + r.width / 2;
    });
    drag = {
      key,
      tenant: tenants()[fromIndex],
      fromIndex,
      toIndex: fromIndex,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      vertical,
      slotCenters,
      startScroll: vertical ? nav.scrollTop : nav.scrollLeft,
      active: false,
      ghost: null,
    };
    if (e.pointerType === 'touch') {
      drag.holdTimer = window.setTimeout(() => activateDrag(e.clientX, e.clientY), TOUCH_HOLD_MS);
      window.addEventListener('touchmove', onTouchMove, { passive: false });
    }
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onDragKeyDown);
  });

  nav.addEventListener('keydown', (e) => {
    if (drag) return;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const delta =
      e.key === 'ArrowUp' || e.key === 'ArrowLeft'
        ? -1
        : e.key === 'ArrowDown' || e.key === 'ArrowRight'
          ? 1
          : 0;
    if (!delta) return;
    const anchor =
      e.target instanceof Element && e.target.closest<HTMLAnchorElement>('a[data-tenant]');
    if (!anchor || !nav.contains(anchor)) return;
    if (!canReorder()) return;
    e.preventDefault();
    const key = anchor.dataset.tenant;
    if (!key) return;
    const from = tenants().findIndex((t) => tenantKeyOf(t) === key);
    if (from < 0) return;
    const to = Math.max(0, Math.min(tenants().length - 1, from + delta));
    if (to === from) return;
    commitReorder(from, to, { refocusKey: key });
  });
}
