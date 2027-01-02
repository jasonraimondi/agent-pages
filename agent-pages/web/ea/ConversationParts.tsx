import type { ReactNode } from 'react';
import type { Talk } from './conversation.ts';
import {
  ASK,
  fieldId,
  NEW,
  TICKET,
  type ShownLine,
  type TicketWork,
  type Work,
} from './conversation-types.ts';
import {
  ConversationView,
  NewRequestView,
  SteerView,
  TicketStartView,
  DraftUpdateView,
} from './ConversationParts.view.tsx';

export const deliveryOf = (talk: Talk, line: ShownLine) => ({
  line,
  late: talk.isLate(line),
  delivery: line.state ? talk.stateText(line) : undefined,
});

export const pendingRows = (talk: Talk, id: string) =>
  talk.pendingOf(id).map((message) => ({
    message,
    onEdit: () => talk.edit(message),
    onRetry: () => talk.again(message),
  }));

/** The conversation of a workstream, or nothing until there is one or the user opens it. */
export function Conversation(talk: Talk, { ws }: { ws: Work }) {
  const { lines, earlier } = ws.conversation ?? { lines: [], earlier: 0 };
  const pending = pendingRows(talk, ws.id);
  if (!talk.linkOf() || !(lines.length || pending.length || talk.composer(ws.id).open)) return null;
  return (
    <ConversationView
      talk={talk}
      id={ws.id}
      lines={lines.map((line) => deliveryOf(talk, line))}
      pending={pending}
      earlier={earlier}
      onEarlier={() => talk.expand(ws.id)}
      lost={Boolean(talk.getView()?.lostLines)}
    />
  );
}

/** The newest thing the EA wrote in a workstream, and the way into the conversation. */
export function Steer(talk: Talk, { ws }: { ws: Work }) {
  if (!talk.linkOf()) return null;
  const last = ws.conversation?.lines.findLast((line) => line.from === 'ea');
  return <SteerView id={`${fieldId(ws.id)}/open`} last={last} onOpen={() => talk.open(ws.id)} />;
}

/** `children` stand beside the button. */
export function NewRequest(
  talk: Talk,
  { current, children }: { current?: string | null; children?: ReactNode },
) {
  const landed = talk.landed(current);
  const allowed = Boolean(talk.linkOf());
  const elsewhere = allowed
    ? (talk.getView()?.workstreams.filter((ws) => landed.includes(ws.id)) ?? [])
    : [];
  return (
    <NewRequestView
      talk={talk}
      allowed={allowed}
      open={allowed && talk.composer(NEW).open}
      pending={allowed ? pendingRows(talk, NEW) : []}
      elsewhere={elsewhere}
      onOpen={() => talk.open(NEW)}
      canAsk={Boolean(talk.getView()?.links.ask)}
      asking={talk.composer(ASK).open}
      onAsk={() => talk.open(ASK)}
    >
      {children}
    </NewRequestView>
  );
}

type Start = { number: string; canStart: boolean; ws?: Work; isLocal?: boolean };

/** The way to start a ticket, or on to `ws` with what he typed for one that is in work already. */
export function TicketStart(talk: Talk, { number, canStart, ws, isLocal }: Start) {
  if (!talk.linkOf()) return null;
  const id = TICKET + number;
  const open = talk.composer(id).open;
  if (!open && (ws || !canStart)) return null;
  const cannot = ws
    ? `${number} is already in work. You can go on with your text there, and pick the mode again.`
    : canStart
      ? ''
      : `${number} is not in your list now, so it cannot start.`;
  const isStarting = talk.messages().some((m) => m.ticket === number && !m.refused);
  return (
    <TicketStartView
      talk={talk}
      id={id}
      number={number}
      open={open}
      ws={ws}
      cannot={cannot}
      isLocal={isLocal}
      isStarting={isStarting}
      onOpen={() => {
        if (!isStarting) talk.open(id);
      }}
    />
  );
}

/**
 * Asks the EA for the draft of an update to a ticket, unless the brief has one. The number is all that the message
 * says of the ticket, because its other words come from other people.
 */
export function DraftUpdate(talk: Talk, { ws, number }: { ws: TicketWork; number: string }) {
  if (!talk.linkOf() || ws.questions.some(({ draft }) => draft?.ticket === number)) return null;
  const text = `Draft an update for ${number} and show it to me here. Post nothing yet.`;
  const lines = ws.conversation?.lines ?? [];
  const isAsked =
    lines.some((line) => line.text === text && line.state !== 'acted') ||
    talk.messages().some((m) => m.workstream === ws.id && m.text === text && !m.refused);
  // Two devices that see the same conversation make one message.
  const key = `draft-${number}-${lines.at(-1)?.id ?? 'first'}`;
  function ask() {
    if (!isAsked) talk.post({ key, workstream: ws.id, mode: 'auto', text, attachments: [] });
  }
  return <DraftUpdateView number={number} isAsked={isAsked} onAsk={ask} />;
}
