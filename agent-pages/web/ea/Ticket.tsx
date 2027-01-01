import type { TicketRow } from './ticket-data.ts';
import { rowId, type TicketState } from './tickets.ts';
import { TicketView } from './Ticket.view.tsx';

function dueDay(day: string) {
  const date = new Date(`${day}T00:00`);
  const isThisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
}

export function Ticket({ ticket, state }: { ticket: TicketRow; state: TicketState }) {
  const { number, due, links } = ticket;
  const ws = state.workOf(number);
  const list = state.list();
  const closing = state.closingOf(number);
  const isListed = list?.tickets?.some((ticket) => ticket.number === number);
  const gone = Boolean(closing?.undo || (closing?.step === 'refused' && !isListed));
  const isClosing = closing?.step === 'closing';
  const isChoosing = closing?.step === 'choosing' || isClosing;
  // While nobody knows whether it is closed, "Keep open" could do the opposite.
  const isUnclear = isClosing || Boolean(closing?.isUnclear);
  const canClose =
    Boolean(links?.close || isChoosing) && !state.talk.openTickets().includes(number);
  return (
    <TicketView
      id={rowId(number)}
      ticket={ticket}
      ws={ws}
      closed={gone}
      canUndo={Boolean(closing?.undo)}
      isUndoing={closing?.step === 'undoing'}
      closedAs={closing?.state}
      canClose={canClose}
      isChoosing={isChoosing}
      isClosing={isClosing}
      isUnclear={isUnclear}
      closingTo={closing?.to}
      problem={closing?.problem}
      due={due ? `Due ${dueDay(due)}` : undefined}
      showLocal={Boolean(ticket.isLocal && !list?.isLocal)}
      TicketStart={state.talk.TicketStart}
      onToggle={() => {
        if (!isUnclear) state.toggleClosing(ticket);
      }}
      onUndo={() => {
        if (closing) state.undo(number, closing);
      }}
      onCloseAs={(to) => {
        if (closing) state.closeAs(ticket, closing, to);
      }}
    />
  );
}
