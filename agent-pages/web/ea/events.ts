import { askPulls } from './Pulls.tsx';
import type { Status } from '../shared/events.ts';
import { refreshAttention } from '../shell/blocked.ts';
import { refreshPages } from '../shell/navigation.ts';
import { conflicts } from '../../answer.mjs';
import { connectEvents } from '../shared/events.ts';
import { PAGE, deskChannel, draw, prepare, openDesk } from './desk.ts';
import { talk, linear } from './messages.ts';
import { answers, overall, overallDraft } from './answers.ts';
import { dropped } from './kept.ts';
import { current, keepPlace, revealSend, listenForCard } from './navigation.ts';
import { view } from './brief.ts';
import { askEaLater, load } from './loading.ts';
import { refused, sending, anyConflict, anyUnsaved, anyFailing, uploadTargets } from './submit.ts';

export let connectionStatus: Status = 'connecting';
export let updateAvailable = false;

export function startDesk(redraw: () => void) {
  prepare(redraw);
  setInterval(() => {
    if (view && !document.hidden) keepPlace(draw);
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) talk.foldRead();
  });
  document.addEventListener('focusin', revealSend);
  // An empty note with nothing to answer goes once he left it, and after the click that left it has landed.
  document.addEventListener('focusout', (e) => {
    if (e.target instanceof Element && e.target.id === 'overall-notes') setTimeout(draw, 300);
  });
  document.addEventListener('input', revealSend);
  visualViewport!.addEventListener('resize', revealSend);

  openDesk();
  listenForCard();
  addEventListener('beforeunload', (e) => {
    const disconnected = connectionStatus === 'offline' || connectionStatus === 'reconnecting';
    if (
      anyConflict() ||
      anyFailing() ||
      dropped.size > 0 ||
      talk.unsent() ||
      (disconnected && anyUnsaved())
    ) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  addEventListener('pagehide', () => {
    if (conflicts(overall).length === 0) overallDraft.beacon();
    for (const answer of [...answers.values(), ...dropped.values()])
      if (conflicts(answer).length === 0) answer.draft.beacon();
  });

  connectEvents({
    channel: deskChannel,
    current: () => current!,
    isDirty: () =>
      anyConflict() ||
      anyUnsaved() ||
      dropped.size > 0 ||
      sending ||
      refused !== null ||
      uploadTargets().some((a) => a.uploads.size > 0 || a.failed.length > 0) ||
      talk.busy(),
    onOpen: () => {
      void load({ resend: true }).then(talk.flush);
      void refreshPages();
      void refreshAttention();
    },
    // Another page may just have saved a newer answer, which a failed save sent again now would replace.
    onLinks: () => {
      void load({ resend: false });
      void refreshPages();
      void refreshAttention();
    },
    onMessage: (message) => {
      const { kind, page } = message as { kind: string; page?: string };
      if (kind === 'pulls') return askPulls();
      if (kind === 'ea') return askEaLater(0);
      // The first ticket of a repository brings the link to the list.
      if (kind === 'tickets') return view?.links.tickets ? linear.ask() : load({ resend: false });
      if (page !== PAGE) void load({ resend: !['draft', 'conversation', 'live'].includes(kind) });
    },
    onWake: ({ online }) => {
      void load({ resend: online }).then(talk.flush);
      void refreshPages();
      void refreshAttention();
    },
    onStatus: (next) => {
      connectionStatus = next;
      draw();
    },
    onUpdate: (available) => {
      updateAvailable = available;
      draw();
    },
  });
}
