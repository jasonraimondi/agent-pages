import { failedLine } from '../shared/failures.tsx';
import { linear } from './messages.ts';
import { STATUS } from './labels.ts';
import type { Card } from './types.ts';
import { Star, Tab } from './Tabs.tsx';

export function StarView({
  ws,
  isOn,
  isSaving,
  problem,
  toggle,
}: {
  ws: Card;
  isOn: boolean;
  isSaving: boolean;
  problem: string;
  toggle: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <>
      <button
        type="button"
        className="star"
        id={`${ws.id}/star`}
        aria-label={`Star ${ws.name}`}
        aria-pressed={isOn}
        aria-disabled={isSaving}
        title="Your EA does starred cards first. A star approves nothing."
        onClick={toggle}
      >
        {isOn ? '★' : '☆'}
      </button>
      <span role="status">{problem ? failedLine(problem) : null}</span>
    </>
  );
}

export function TabView({
  ws,
  open,
  done,
  status,
  message,
  active,
  unread,
  star,
}: {
  ws: Card;
  open: number;
  done: number;
  status: keyof typeof STATUS;
  message: string | null;
  active: boolean;
  unread?: boolean;
  star: boolean;
}) {
  return (
    <li className="card">
      <a
        href={'#' + ws.id}
        id={`${ws.id}/tab`}
        data-id={ws.id}
        aria-current={active ? 'page' : undefined}
      >
        <span className="waiting" hidden={open === 0}>
          {open}
        </span>
        {ws.name}
        <span className="status" data-status={status}>
          {STATUS[status]}
          <span className="ready" hidden={done === 0}>{`${done} ready`}</span>
        </span>
        {message ? (
          <span className="status" data-status="unread">{`Message: ${message}`}</span>
        ) : null}
        {unread ? (
          <span className="status" data-status="unread">
            Answer not read
          </span>
        ) : null}
      </a>
      {star ? <Star ws={ws} /> : null}
    </li>
  );
}

export function TabsView({
  active,
  done,
  open,
  goToTickets,
}: {
  active: Card[];
  done: Card[];
  open: number;
  goToTickets: () => void;
}) {
  const tabs = (workstreams: Card[]) => workstreams.map((ws) => <Tab key={ws.id} ws={ws} />);
  return (
    <>
      <ul id="tabs">{tabs(active)}</ul>
      <linear.TicketsButton class="tickets-row" onClick={goToTickets} />
      {done.length ? (
        <details id="done" className="shelf">
          <summary id="done-name" className="group-name">
            Done <span className="count">{done.length}</span>
            <span className="waiting" hidden={open === 0}>
              {open}
            </span>
          </summary>
          <ul>{tabs(done)}</ul>
        </details>
      ) : null}
    </>
  );
}
