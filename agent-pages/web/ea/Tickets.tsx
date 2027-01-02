import type { MouseEventHandler, ToggleEventHandler } from 'react';
import { difference, isFresh } from '../../ea/ticket-state.mjs';
import { clockTime, duration, type TicketWork } from './conversation-types.ts';
import type { TicketState } from './tickets.ts';
import {
  DraftTicketView,
  TicketsButtonView,
  TicketsView,
  TicketStatesView,
} from './Tickets.view.tsx';

// The status whose mark each kind of state borrows.
const MARKS: Record<string, string> = {
  started: 'in-progress',
  completed: 'done',
  canceled: 'dropped',
  duplicate: 'dropped',
};

type ButtonProps = { id?: string; class?: string; onClick: MouseEventHandler<HTMLButtonElement> };

/** A way to the list from elsewhere on the page, there for as long as the list is. */
export function TicketsButton(state: TicketState, { id, class: name, onClick }: ButtonProps) {
  const seen = state.look();
  if (!seen) return null;
  return (
    <TicketsButtonView id={id} name={name} onClick={onClick} count={seen.count} late={seen.late} />
  );
}

export function Tickets(
  state: TicketState,
  { open, onToggle }: { open: boolean; onToggle: ToggleEventHandler<HTMLDetailsElement> },
) {
  const seen = state.look();
  if (!seen) return null;
  const { isKnown, hasTeams, isStale, here } = seen;
  const list = state.list();
  const { teams = [], readAt = null, hasMore } = list ?? {};
  const age = state.ageOfList();
  const wrong = list && !list.isLocal && hasTeams ? state.trouble(list, age) : '';
  const line = !state.getLink()
    ? state.wasLocal()
      ? 'This repository uses no tickets on this Mac now.'
      : 'Linear is off here.'
    : !hasTeams
      ? 'No team is picked yet.'
      : list?.isLocal
        ? here
          ? ''
          : 'On this Mac and not done. Your EA keeps their state, and you can close one here.'
        : wrong
          ? ''
          : !list && state.getPlace() !== 'linear'
            ? 'Loading your tickets…'
            : readAt === null
              ? 'Loading your tickets from Linear…'
              : `Assigned to you and not done, in ${state.names.format(teams)}. Updated ${duration(age)} ago.`;
  const needsSettings =
    !hasTeams || list?.problem?.kind === 'refused' || list?.problem?.kind === 'unreadable';
  const pressed = state.isPressed();
  function toggle(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target !== e.currentTarget) return;
    onToggle(e);
    state.forgetClosed(e.currentTarget.open);
  }
  return (
    <TicketsView
      open={open}
      onToggle={toggle}
      state={state}
      rows={seen.shown}
      count={seen.count}
      late={seen.late}
      line={line}
      wrong={wrong}
      here={here}
      settings={needsSettings ? list?.links.settings.href : undefined}
      showRefresh={Boolean((list?.links.refresh && (isKnown || isStale)) || pressed)}
      pressed={pressed}
      refreshLabel={pressed ? 'Asking Linear…' : isStale ? 'Try again' : 'Refresh'}
      onRefresh={state.refresh}
      said={state.said()}
      hasMore={Boolean(hasTeams && hasMore)}
    />
  );
}

/** The state of each ticket that a workstream names. Its height is the same before the state comes. */
export function TicketStates(state: TicketState, { ws }: { ws: TicketWork }) {
  if (!state.getLink() || !ws.tickets) return null;
  const age = state.ageOfList();
  const list = state.list();
  const rows = [...new Set(ws.tickets)].map((number) => {
    const ticket = list?.linked.find((item) => item.number === number);
    const isNew = Boolean(ticket?.isLocal) || isFresh(age);
    const differs: string = difference(ws, ticket, ticket?.isLocal ? 0 : age);
    const label = ticket
      ? `${isNew ? '' : 'was '}${ticket.state}`
      : !list
        ? state.getPlace() === 'linear'
          ? 'Asking Linear…'
          : 'Reading…'
        : !list.isLocal && !list.teams.length
          ? 'No team is picked yet'
          : list.isAsking
            ? 'Asking Linear…'
            : 'State not known';
    return {
      number,
      url: ticket?.url,
      label,
      differs,
      mark: isNew && ticket ? MARKS[ticket.type] : undefined,
      showDraft: Boolean(differs && ticket && !ticket.isLocal),
      age:
        ticket && !ticket.isLocal
          ? !isNew && list?.readAt != null
            ? `at ${clockTime(list.readAt)}`
            : age < 60_000
              ? 'just now'
              : `${duration(age)} ago`
          : '',
    };
  });
  return <TicketStatesView rows={rows} ws={ws} DraftUpdate={state.talk.DraftUpdate} />;
}

/** What Linear says of the ticket that a draft is for. Its height is the same before the answer comes. */
export function DraftTicket(
  state: TicketState,
  { draft: { ticket: number, from } }: { draft: { ticket: string; from?: string } },
) {
  if (!state.getLink()) return null;
  const list = state.list();
  const ticket = [...(list?.tickets ?? []), ...(list?.linked ?? [])].find(
    (ticket) => ticket.number === number,
  );
  const isMoved = ticket && isFresh(state.ageOfList()) && ticket.state !== from;
  return (
    <DraftTicketView
      number={number}
      url={ticket?.url}
      title={ticket && 'title' in ticket ? ticket.title : undefined}
      moved={isMoved ? ticket.state : undefined}
    />
  );
}
