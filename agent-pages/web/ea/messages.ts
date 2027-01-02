import { conversations } from './conversation.ts';
import { NEW } from './conversation-types.ts';
import { tickets } from './tickets.ts';
import { ticketsOf } from '../../ea/ticket-state.mjs';
import { openFolds, $, deskChannel, draw, menu } from './desk.ts';
import { toggleFold } from './folds.ts';
import { current, goToConversation, goToMessage, keepPlace } from './navigation.ts';
import { view } from './brief.ts';
import { load } from './loading.ts';

export const talk = conversations({
  desk: deskChannel,
  getView: () => view,
  draw: () => keepPlace(draw),
  load: () => load({ resend: false }),
  sent(id: string, canMove: boolean) {
    if (!view!.workstreams.some((ws) => ws.id === id)) {
      // An idea saved for later has no card.
      openFolds.add('saved');
      draw();
      return true;
    }
    if (id === current) return true;
    // The focus is where sending left it only while he has done nothing else.
    const { activeElement } = document;
    const isWaiting =
      activeElement === document.body || activeElement?.id === `${talk.fieldId(NEW)}/open`;
    if (!canMove || document.hidden || !isWaiting) return false;
    location.hash = encodeURIComponent(id);
    return true;
  },
  showTickets,
  goTo: goToMessage,
  goToConversation,
});
if (talk.openTickets().length) openFolds.add('tickets');

export const linear = tickets({
  getLink: () => view?.links.tickets,
  getPlace: () => view?.ticketPlace,
  workOf: (number: string) => view!.workstreams.find((ws) => ws.id === view!.ticketWork?.[number]),
  getNamed: () => view!.workstreams.flatMap(ticketsOf),
  talk,
  draw: () => keepPlace(draw),
});

function showTickets() {
  openFolds.add('tickets');
  // React does not know that he closed the fold since it last drew.
  $('.tickets')?.setAttribute('open', '');
}
export function goToTickets() {
  menu.close();
  showTickets();
  $('.tickets')!.scrollIntoView({ behavior: 'instant' });
  $('.tickets > summary')!.focus({ preventScroll: true, focusVisible: true });
}
export function toggleTickets(e: { currentTarget: HTMLDetailsElement }) {
  toggleFold('tickets')(e);
  // The heading that he closed the list with is gone, and the focus with it.
  if (
    !e.currentTarget.open &&
    Array.of<Element | null>(document.body, $('summary', e.currentTarget)).includes(
      document.activeElement,
    )
  )
    $('#open-tickets')?.focus();
}
