import type { ReactNode } from 'react';
import { blocks } from '../../message.mjs';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { failedLine } from '../shared/failures.tsx';
import { elements, rich } from '../shared/messages.tsx';
import { Composer } from './Composer.tsx';
import type { Talk } from './conversation.ts';
import {
  ASK,
  clockTime,
  fieldId,
  MODES,
  NEW,
  type PendingMessage,
  type ShownLine,
  type Work,
} from './conversation-types.ts';

export function MessageText({ text }: { text: string }) {
  return <div className="formatted">{elements(blocks(text))}</div>;
}

export type Delivery = { line: ShownLine; late: boolean; delivery?: string };

export function LineView({ line, late, delivery }: Delivery) {
  const time = <time dateTime={line.at}>{clockTime(line.at)}</time>;
  if (line.kind === 'progress')
    return (
      <li className="update">
        {time}
        <span>{rich(line.text)}</span>
      </li>
    );
  return (
    <li className={line.from === 'user' ? 'mine' : 'theirs'}>
      <div className="by">
        <strong>{line.from === 'user' ? 'You' : 'Your EA'}</strong>
        {line.ticket ? (
          'url' in line.ticket ? (
            <a className="tag" href={line.ticket.url} target="_blank" rel="noreferrer">
              {line.ticket.id}
            </a>
          ) : (
            <span className="tag">{line.ticket.id}</span>
          )
        ) : null}
        {line.thread ? (
          <a className="tag" href={line.thread.url} target="_blank" rel="noreferrer">
            Slack thread
          </a>
        ) : null}
        {line.isPlan ? <span className="tag">{MODES.plan.label}</span> : null}
        {line.isQuestion ? <span className="tag">{MODES.ask.label}</span> : null}
        {line.size ? <span className="tag">{MODES.ticket.label}</span> : null}
        {line.mode && line.mode !== 'auto' ? (
          <span className="tag">{MODES[line.mode].label}</span>
        ) : null}
        {time}
      </div>
      <MessageText text={line.text} />
      <AttachmentChips attachments={line.attachments} notes={line.text} />
      {delivery ? <div className={late ? 'delivery late' : 'delivery'}>{delivery}</div> : null}
    </li>
  );
}

export type Pending = { message: PendingMessage; onEdit: () => void; onRetry: () => void };

export function PendingView({ message, onEdit, onRetry }: Pending) {
  const { text, mode, refused, failed, ticket } = message;
  return (
    <li className="mine pending">
      <div className="by">
        <strong>You</strong>
        {ticket ? <span className="tag">{ticket}</span> : null}
        {mode !== 'auto' ? <span className="tag">{MODES[mode].label}</span> : null}
      </div>
      <MessageText text={text} />
      <div className="delivery" role="status">
        {refused
          ? failedLine(`Not sent: ${refused}`)
          : failed
            ? failedLine(`Not sent yet: ${failed}. Trying again…`, true)
            : 'Sending…'}
      </div>
      {refused ? (
        <div className="composer-tools">
          <button type="button" onClick={onEdit}>
            Edit
          </button>
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : null}
    </li>
  );
}

type ConversationProps = {
  talk: Talk;
  id: string;
  lines: Delivery[];
  pending: Pending[];
  earlier: number;
  onEarlier: () => void;
  lost: boolean;
};

export function ConversationView({
  talk,
  id,
  lines,
  pending,
  earlier,
  onEarlier,
  lost,
}: ConversationProps) {
  return (
    <>
      <h3 id={`${id}/conversation`} tabIndex={-1}>
        Conversation
      </h3>
      {earlier ? (
        <button type="button" onClick={onEarlier}>{`Show ${earlier} earlier`}</button>
      ) : null}
      {lost ? (
        <p className="notes">
          Some replies on this desk cannot be read, so one can be missing here.
        </p>
      ) : null}
      <ol key="lines" className="lines">
        {lines.map((shown) => (
          <LineView key={shown.line.id} {...shown} />
        ))}
        {pending.map((row) => (
          <PendingView key={row.message.key} {...row} />
        ))}
      </ol>
      <Composer
        key="composer"
        talk={talk}
        id={id}
        label="Message your EA about this"
        closable={!lines.length && !pending.length}
      />
    </>
  );
}

export function SteerView({
  id,
  last,
  onOpen,
}: {
  id: string;
  last?: ShownLine;
  onOpen: () => void;
}) {
  return (
    <div className="steer">
      {last ? (
        <p>
          <time dateTime={last.at}>{clockTime(last.at)}</time>{' '}
          {last.kind === 'progress' ? rich(last.text) : 'Your EA replied.'}
        </p>
      ) : null}
      <button type="button" id={id} onClick={onOpen}>
        Message
      </button>
    </div>
  );
}

type NewRequestProps = {
  talk: Talk;
  allowed: boolean;
  open: boolean;
  pending: Pending[];
  elsewhere: Work[];
  onOpen: () => void;
  canAsk: boolean;
  asking: boolean;
  onAsk: () => void;
  children?: ReactNode;
};

export function NewRequestView({
  talk,
  allowed,
  open,
  pending,
  elsewhere,
  onOpen,
  canAsk,
  asking,
  onAsk,
  children,
}: NewRequestProps) {
  if (!allowed) return <div className="ways">{children}</div>;
  return (
    <>
      <div className="ways">
        {open ? null : (
          <button
            type="button"
            className="new-request"
            id={`${fieldId(NEW)}/open`}
            onClick={onOpen}
          >
            New request
          </button>
        )}
        {canAsk && !asking ? (
          <button type="button" id={`${fieldId(ASK)}/open`} onClick={onAsk}>
            Ask a question
          </button>
        ) : null}
        {children}
      </div>
      {open ? (
        <Composer talk={talk} id={NEW} label="What do you want to work on?" closable />
      ) : null}
      {canAsk && asking ? (
        <Composer talk={talk} id={ASK} label="What do you want to know?" closable />
      ) : null}
      {pending.length ? (
        <ol className="lines">
          {pending.map((row) => (
            <PendingView key={row.message.key} {...row} />
          ))}
        </ol>
      ) : null}
      <div className="landed" role="status">
        {elsewhere.map((ws) => (
          <p key={ws.id}>
            Sent: <a href={`#${encodeURIComponent(ws.id)}`}>open {ws.name}</a>
          </p>
        ))}
      </div>
    </>
  );
}

type StartProps = {
  talk: Talk;
  id: string;
  number: string;
  open: boolean;
  ws?: Work;
  cannot: string;
  isLocal?: boolean;
  isStarting: boolean;
  onOpen: () => void;
};

export function TicketStartView({
  talk,
  id,
  number,
  open,
  ws,
  cannot,
  isLocal,
  isStarting,
  onOpen,
}: StartProps) {
  if (open)
    return (
      <Composer
        talk={talk}
        id={id}
        label="Anything to add for your EA? You can leave this empty."
        closable
        ws={ws}
        cannot={cannot}
        isLocal={isLocal}
      />
    );
  return (
    <button
      type="button"
      id={`${fieldId(id)}/open`}
      aria-label={isStarting ? undefined : `Start ${number}`}
      aria-disabled={isStarting}
      onClick={onOpen}
    >
      {isStarting ? 'Starting…' : 'Start'}
    </button>
  );
}

export function DraftUpdateView({
  number,
  isAsked,
  onAsk,
}: {
  number: string;
  isAsked: boolean;
  onAsk: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={isAsked ? undefined : `Draft an update for ${number}`}
      aria-disabled={isAsked}
      onClick={onAsk}
    >
      {isAsked ? 'Draft asked for' : 'Draft an update'}
    </button>
  );
}
