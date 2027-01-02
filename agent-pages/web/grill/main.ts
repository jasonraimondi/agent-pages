import { conflicts } from '../../answer.mjs';
import { connectEvents } from '../shared/events.ts';
import { scrollBehavior } from '../shared/place.ts';
import { refreshAttention } from '../shell/blocked.ts';
import { drawer } from '../shell/drawer.ts';
import { drawHeader, refreshPages } from '../shell/navigation.ts';
import { draw, drawSession } from './draw.tsx';
import {
  allCards,
  anyUnsaved,
  loadSession,
  loadSessions,
  newBelow,
  newQuestion,
  refresh,
  rememberGrillPlace,
  updateNewBelow,
} from './sessions.ts';
import { PAGE, state } from './state.ts';

drawHeader();
rememberGrillPlace();
drawer(document.getElementById('drawer-toggle')!, document.getElementById('drawer')!);
drawSession();

newBelow.addEventListener('click', () =>
  newQuestion?.scrollIntoView({ behavior: scrollBehavior() }),
);
addEventListener('scroll', updateNewBelow, { passive: true });
addEventListener('resize', updateNewBelow);
addEventListener('hashchange', loadSession);
// The browser found searched text in a folded round, and shows only the part that holds it.
addEventListener('beforematch', (e) => {
  const round = e.target instanceof Element && e.target.closest<HTMLElement>('.round');
  if (!round) return;
  state.unfolded.add(Number(round.dataset.round));
  draw();
});
const anyConflict = () => allCards().some((c) => conflicts(c).length > 0);
const anyFailing = () => allCards().some((c) => c.draft.failing());
addEventListener('beforeunload', (e) => {
  const disconnected =
    state.connectionStatus === 'offline' || state.connectionStatus === 'reconnecting';
  if (anyConflict() || anyFailing() || (disconnected && anyUnsaved())) {
    e.preventDefault();
    e.returnValue = '';
  }
});
addEventListener('pagehide', () => {
  for (const card of allCards()) card.draft.beacon();
});

connectEvents({
  channel: `grill:${location.pathname.match(/\/t\/([^/]+)\//)?.[1]}`,
  current: () => state.current ?? '',
  isDirty: () =>
    anyConflict() ||
    anyUnsaved() ||
    state.submittingCount > 0 ||
    state.refused !== null ||
    allCards().some((c) => c.uploads.size > 0 || c.failed.length > 0),
  onOpen: () => {
    void refresh();
    void refreshPages();
    void refreshAttention();
  },
  onLinks: () => {
    void refresh();
    void refreshPages();
    void refreshAttention();
  },
  onMessage: async (message) => {
    if (!message || typeof message !== 'object' || !('session' in message)) {
      await loadSessions();
      draw();
      return;
    }
    if ('kind' in message && (message.kind === 'draft' || message.kind === 'live')) {
      if (message.session === state.current && (!('page' in message) || message.page !== PAGE))
        await loadSession();
      return;
    }
    await loadSessions();
    if (message.session === state.current) await loadSession();
    else draw();
  },
  onWake: () => {
    void refresh();
    void refreshPages();
    void refreshAttention();
  },
  onStatus: (next) => {
    state.connectionStatus = next;
    draw();
  },
  onUpdate: (available) => {
    state.updateAvailable = available;
    draw();
  },
});
