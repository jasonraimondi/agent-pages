import type { ComponentType, MouseEventHandler, ToggleEventHandler } from 'react';
import type { TicketWork } from './conversation-types.ts';
import type { TicketRow } from './ticket-data.ts';
import type { TicketState } from './tickets.ts';
import { Ticket } from './Ticket.tsx';

type ButtonProps = {
  id?: string;
  name?: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  count: string;
  late: string;
};

export function TicketsButtonView({ id, name, onClick, count, late }: ButtonProps) {
  return (
    <button type="button" id={id} className={name} onClick={onClick}>
      Your tickets
      {count ? (
        <>
          {' '}
          <span className="total">{count}</span>
        </>
      ) : null}
      {late ? (
        <>
          {' '}
          <span className="delivery late">{late}</span>
        </>
      ) : null}
    </button>
  );
}

type Props = {
  open: boolean;
  onToggle: ToggleEventHandler<HTMLDetailsElement>;
  state: TicketState;
  rows: TicketRow[];
  count: string;
  late: string;
  line: string;
  wrong: string;
  here: string;
  settings?: string;
  showRefresh: boolean;
  pressed: boolean;
  refreshLabel: string;
  onRefresh: () => void;
  said: string;
  hasMore: boolean;
};

export function TicketsView({
  open,
  onToggle,
  state,
  rows,
  count,
  late,
  line,
  wrong,
  here,
  settings,
  showRefresh,
  pressed,
  refreshLabel,
  onRefresh,
  said,
  hasMore,
}: Props) {
  return (
    <details className="tickets" open={open} onToggle={onToggle}>
      <summary>
        <span>{count ? `Your tickets (${count})` : 'Your tickets'}</span>
        {late ? <span className="delivery late">{late}</span> : null}
      </summary>
      <div className="about">
        <p className="notes">
          {line}
          <span className="delivery late" role="status">
            {wrong}
          </span>
          <span className="delivery late" role="status">
            {here}
          </span>
        </p>
        {settings ? <a href={settings}>Open Settings</a> : null}
        {showRefresh ? (
          <button type="button" aria-disabled={pressed} onClick={onRefresh}>
            {refreshLabel}
          </button>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {said}
      </p>
      {rows.length ? (
        <ul>
          {rows.map((ticket) => (
            <Ticket key={ticket.number} ticket={ticket} state={state} />
          ))}
        </ul>
      ) : null}
      {hasMore ? (
        <p className="notes">There can be more: only the 100 that changed last are read.</p>
      ) : null}
    </details>
  );
}

type StatesProps = {
  rows: {
    number: string;
    url?: string | null;
    label: string;
    differs: string;
    mark?: string;
    showDraft: boolean;
    age: string;
  }[];
  ws: TicketWork;
  DraftUpdate: ComponentType<{ ws: TicketWork; number: string }>;
};

export function TicketStatesView({ rows, ws, DraftUpdate }: StatesProps) {
  return (
    <ul className="ticket-states">
      {rows.map(({ number, url, label, differs, mark, showDraft, age }) => (
        <li key={number} className={differs ? 'differs' : undefined}>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer">
              {number}
            </a>
          ) : (
            <span className="number">{number}</span>
          )}
          <span className="status" data-status={mark}>
            <span>{label}</span>
          </span>
          {showDraft ? <DraftUpdate ws={ws} number={number} /> : null}
          <p>
            {differs ? (
              <>
                <span>{differs}</span>{' '}
              </>
            ) : null}
            {age ? <span className="age">{age}</span> : null}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function DraftTicketView({
  number,
  url,
  title,
  moved,
}: {
  number: string;
  url?: string | null;
  title?: string;
  moved?: string;
}) {
  return (
    <p className="ticket">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          {number}
        </a>
      ) : (
        <span className="number">{number}</span>
      )}
      <span className="title" title={title}>
        {title}
      </span>
      {moved ? <span className="now">{`Now ${moved} in Linear`}</span> : null}
    </p>
  );
}
