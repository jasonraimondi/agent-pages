import type { ComponentType } from 'react';
import { failedLine } from '../shared/failures.tsx';
import type { TicketWork, Work } from './conversation-types.ts';
import type { TicketRow } from './ticket-data.ts';

type Props = {
  id: string;
  ticket: TicketRow;
  ws?: TicketWork;
  closed: boolean;
  closedAs?: string;
  canUndo: boolean;
  isUndoing: boolean;
  canClose: boolean;
  isChoosing: boolean;
  isClosing: boolean;
  isUnclear: boolean;
  closingTo?: string;
  problem?: string;
  due?: string;
  showLocal: boolean;
  TicketStart: ComponentType<{ number: string; canStart: boolean; ws?: Work; isLocal?: boolean }>;
  onToggle: () => void;
  onUndo: () => void;
  onCloseAs: (to: 'Done' | 'Canceled') => void;
};

export function TicketView({
  id,
  ticket,
  ws,
  closed,
  closedAs,
  canUndo,
  isUndoing,
  canClose,
  isChoosing,
  isClosing,
  isUnclear,
  closingTo,
  problem,
  due,
  showLocal,
  TicketStart,
  onToggle,
  onUndo,
  onCloseAs,
}: Props) {
  const { number, title, url, state, isStarted, priority, isLocal, links } = ticket;
  if (closed)
    return (
      <li id={id} className="gone" key="closed">
        <div className="what" key="gone">
          <p tabIndex={-1}>
            {number} {title}
          </p>
          <p className="facts">
            {canUndo ? <span>{`Closed as ${closedAs}`}</span> : null}
            {problem ? failedLine(problem) : null}
          </p>
        </div>
        {canUndo ? (
          <button
            type="button"
            key="undo"
            className="undo"
            aria-label={isUndoing ? undefined : `Undo closing ${number}`}
            aria-disabled={isUndoing}
            onClick={onUndo}
          >
            {isUndoing ? 'Undoing…' : 'Undo'}
          </button>
        ) : null}
      </li>
    );

  return (
    <li id={id} key="open">
      <div className="what" key="what">
        <p>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer">
              {number}
            </a>
          ) : (
            number
          )}{' '}
          {title}
        </p>
        <p className="facts">
          {state ? (
            <span className="status" data-status={isStarted ? 'in-progress' : undefined}>
              {state}
            </span>
          ) : null}
          {showLocal ? <span>On this Mac</span> : null}
          {priority ? <span>{priority}</span> : null}
          {due ? <span>{due}</span> : null}
          {ws ? (
            <span className="work">
              {ws.status === 'done' ? 'Done' : 'In work'}:{' '}
              <a href={`#${encodeURIComponent(ws.id)}`}>{ws.name}</a>
            </span>
          ) : null}
        </p>
      </div>
      <TicketStart
        key="start"
        number={number}
        canStart={Boolean(links?.start)}
        ws={ws}
        isLocal={isLocal}
      />
      {canClose ? (
        <button
          type="button"
          key="close"
          className="close"
          aria-label={isChoosing ? `Keep ${number} open` : `Close ${number}`}
          aria-disabled={isUnclear}
          onClick={onToggle}
        >
          {isChoosing ? 'Keep open' : 'Close'}
        </button>
      ) : null}
      {/* The two choices have a line of their own so a second tap on Close hits neither. */}
      {canClose && isChoosing ? (
        <div key="choice" className="closing" role="group" aria-label={`Close ${number}`}>
          <p>
            {`Is ${number} done, or do you cancel it?`}
            {ws && ws.status !== 'done'
              ? ' Its work is open here. An open EA hears of it, or else the next one.'
              : ''}
          </p>
          <button type="button" aria-disabled={isClosing} onClick={() => onCloseAs('Done')}>
            {isClosing && closingTo === 'Done' ? 'Closing…' : 'Done'}
          </button>
          <button type="button" aria-disabled={isClosing} onClick={() => onCloseAs('Canceled')}>
            {isClosing && closingTo === 'Canceled' ? 'Closing…' : 'Cancel ticket'}
          </button>
        </div>
      ) : null}
      {problem ? (
        <p key="problem" className="closing">
          {failedLine(problem)}
        </p>
      ) : null}
    </li>
  );
}
