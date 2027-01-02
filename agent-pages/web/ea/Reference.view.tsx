import { asWritten } from './asWritten.tsx';
import { blocks } from '../../message.mjs';
import { AddressButton } from '../shared/AddressButton.tsx';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { elements, rich } from '../shared/messages.tsx';
import { Fragment } from 'react';
import type { Card } from './types.ts';
import type { PastAnswer } from '../../ea/log.ts';

type Fold = { open: boolean; onToggle: React.ToggleEventHandler<HTMLDetailsElement> };

export const sourceLink = (s: Card['sources'][number]) => (
  <a href={s.href} target="_blank" rel="noreferrer" title={'path' in s ? s.path : undefined}>
    {s.label}
  </a>
);

export function ReferenceView({ ws, fold }: { ws: Card; fold: (title: string) => Fold }) {
  const { done, inFlight, waitingOnOthers } = ws.progress;
  const unasked = waitingOnOthers.filter((w) => !w.asked).length;
  // The key keeps a block's element, and openFolds keeps its state across workstream switches.
  const block = (title: string, rows: React.ReactNode[], extra?: React.ReactNode) => {
    if (rows.length === 0) return null;
    return (
      <details key={title} data-block={title} {...fold(title)}>
        <summary>
          {`${title} (${rows.length})`}
          {extra}
        </summary>
        <ul>
          {rows.map((row, i) => (
            <li key={i}>{row}</li>
          ))}
        </ul>
      </details>
    );
  };
  const blocks = [
    block(
      'Waiting on others',
      waitingOnOthers.map((w) => [
        <strong key="name">{w.who}</strong>,
        ' ',
        w.asked
          ? null
          : [
              <span key="tag" className="tag unasked">
                Not asked yet
              </span>,
              ' ',
            ],
        rich(w.text),
      ]),
      unasked ? <span className="tag unasked">{`${unasked} not asked yet`}</span> : null,
    ),
    block('In flight', inFlight.map(rich)),
    block('Done', done.map(rich)),
    block(
      'Sessions',
      ws.sessions.map((s) => [
        <strong key="name">{s.name}</strong>,
        ' ',
        <Fragment key="address">
          <code>{s.terminal}</code>
          <AddressButton address={s.address} />
        </Fragment>,
        [s.agent, s.worktree].filter(Boolean).map((x) => ` · ${x}`),
        s.state ? <div key="state">{rich(s.state)}</div> : null,
        s.closeWhen ? <div key="close">Close when: {rich(s.closeWhen)}</div> : null,
      ]),
    ),
    block('Sources', ws.sources.filter((s) => 'path' in s).map(sourceLink)),
  ].filter(Boolean);
  return blocks.length ? (
    <>
      <h3>Reference</h3>
      {blocks}
    </>
  ) : null;
}

// The status whose mark each task state borrows.
const TASK_STATES = {
  todo: { label: 'To do', status: undefined },
  doing: { label: 'Doing', status: 'in-progress' },
  done: { label: 'Done', status: 'done' },
  dropped: { label: 'Dropped', status: 'dropped' },
};

type Task = Card['tasks'][number] & { age: string | null };

export function TasksView({
  left,
  finished,
  done,
  dropped,
  ...fold
}: Fold & { left: Task[]; finished: Task[]; done: number; dropped: number }) {
  const row = (t: Task, reasons: React.ReactNode[]) => (
    <li key={t.id}>
      <span className="status" data-status={TASK_STATES[t.state].status}>
        {TASK_STATES[t.state].label}
      </span>
      <div>
        {rich(t.text)}
        {t.url ? (
          <>
            {' '}
            <a href={t.url} target="_blank" rel="noreferrer" aria-label={`Link: ${t.text}`}>
              Link
            </a>
          </>
        ) : null}
        {t.inWork ? <div className="after">{t.age}</div> : null}
        {reasons.map((reason, i) => (
          <div key={i} className="after">
            {reason}
          </div>
        ))}
      </div>
    </li>
  );
  // The key keeps the element of the fold, so it stays open across updates.
  return (
    <>
      <h3>
        Tasks<span>{left.length ? `${left.length} left` : 'none left'}</span>
      </h3>
      {left.length ? (
        <ol key="left">
          {left.map((t) =>
            row(
              t,
              [
                t.after.length
                  ? ['after ', t.after.map((text, i) => [i ? ' · ' : '', rich(text)])]
                  : null,
                t.waitsOn ? ['waits on ', rich(t.waitsOn)] : null,
              ].filter(Boolean),
            ),
          )}
        </ol>
      ) : null}
      {finished.length ? (
        <details key="finished" {...fold}>
          <summary>
            {[done ? `${done} done` : '', dropped ? `${dropped} dropped` : '']
              .filter(Boolean)
              .join(', ')}
          </summary>
          <ul>{finished.map((t) => row(t, []))}</ul>
        </details>
      ) : null}
    </>
  );
}

export function PastAnswersView({
  id,
  answers,
  unreadable,
  status,
  badge,
  ...fold
}: Fold & {
  id: string;
  answers: PastAnswer[];
  unreadable: number[];
  status?: string;
  badge: string | number;
}) {
  return (
    <details className="past" {...fold}>
      <summary id={`${id}/past-answers`}>
        Past answers <span>{badge}</span>
      </summary>
      {status ? <p key="status">{status}</p> : null}
      {unreadable.length ? (
        <p key="unreadable">{`Some answers can be missing here. The page cannot read these submissions: ${unreadable.join(', ')}.`}</p>
      ) : null}
      <ul key="answers">
        {answers.map((a) => (
          <li key={a.key}>
            <time dateTime={a.at}>
              {new Date(a.at).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>
            {a.title ? <h4>{rich(a.title)}</h4> : null}
            {a.text ? <p>{rich(a.text)}</p> : null}
            {a.proposal ? (
              <p className="proposal">
                <span className="label">Proposal</span>
                {rich(a.proposal)}
              </p>
            ) : null}
            {a.answer.length || a.notes.trim() ? (
              <p>
                <span className="label">Your answer</span>
                <strong>{a.answer.join(' · ')}</strong>
                <span className="note">{a.notes.trim()}</span>
              </p>
            ) : null}
            <AttachmentChips
              attachments={a.attachments?.filter((file) => 'href' in file)}
              notes={a.notes}
            />
            {a.message === undefined ? null : (
              <div className="message">
                <header>
                  <label>Message, edited by you</label>
                </header>
                <div className="formatted">{elements(blocks(a.message))}</div>
              </div>
            )}
            {a.comment ? (
              <div className="message">
                <header>
                  <label>{`${a.comment.ticket ? `Comment on ${a.comment.ticket}` : 'New ticket'}, ${a.comment.isApproved ? 'approved' : 'edited by you and not approved'}`}</label>
                </header>
                <div className="formatted">{asWritten(a.comment.text)}</div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
