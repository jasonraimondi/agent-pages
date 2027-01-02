import { Pulls } from './Pulls.tsx';
import { Fragment } from 'react';
import { failedLine } from '../shared/failures.tsx';
import { Figures } from '../shared/Figures.tsx';
import { Handoff, rich } from '../shared/messages.tsx';
import { talk, linear } from './messages.ts';
import { STATUS } from './labels.ts';
import { Item } from './Item.tsx';
import { Settled } from './Settled.tsx';
import { Later, PutOffLine } from './Later.tsx';
import { Threads, type WorkstreamProps } from './Workstream.tsx';
import { Tasks, Reference, PastAnswers } from './Reference.tsx';
import { sourceLink } from './Reference.view.tsx';

export function WorkstreamView({
  ws,
  headingId,
  reportClass,
  open,
  status,
  aside,
  settled,
  vetoes,
  related,
  links,
  hasItems,
  groups,
  contexts,
}: WorkstreamProps) {
  const figures = <Figures item={ws.id} contexts={contexts} />;
  const row = (label: string, text: string) => (
    <>
      <dt>{label}</dt>
      <dd>{rich(text)}</dd>
    </>
  );
  return (
    <section className="workstream" aria-labelledby={headingId}>
      <header>
        <h2 id={headingId} tabIndex={-1}>
          {ws.name}
        </h2>
        {status ? (
          <span className="status" data-status={status}>
            {STATUS[status]}
          </span>
        ) : null}
        <span className="waiting" hidden={open === 0}>{`${open} waiting on you`}</span>
      </header>
      <p className="headline">{rich(ws.headline)}</p>
      {ws.report ? <p className={reportClass}>{ws.report}</p> : null}
      <Pulls id={ws.id} />
      <linear.TicketStates ws={ws} />
      <Threads ws={ws} />
      <talk.Steer ws={ws} />
      {links.length ? (
        <ul className="links">
          {links.map((s, i) => (
            <li key={i}>{sourceLink(s)}</li>
          ))}
        </ul>
      ) : null}
      {hasItems ? null : figures}
      {ws.handoff ? (
        <section className="handoff">
          <h3>Handoff</h3>
          <Handoff
            href={ws.handoff.href}
            path={ws.handoff.path}
            origin={`It comes from the workstream “${ws.name}” of my brief.`}
          />
        </section>
      ) : null}
      {groups.map(({ kind, title, n, inPlace }) => {
        return (
          <section key={kind} className="group" hidden={inPlace.length === 0}>
            <h3>
              {title}
              <span>{n ? `${n} open` : 'none open'}</span>
            </h3>
            <div>
              {inPlace.map((answer) =>
                answer.isAside ? (
                  <PutOffLine key={`${answer.key} put off`} answer={answer} />
                ) : (
                  <Item key={`${answer.key} ${answer.n}`} answer={answer} />
                ),
              )}
            </div>
          </section>
        );
      })}
      {aside.length ? <Later ws={ws} mine={aside} /> : null}
      {hasItems ? figures : null}
      <section className="group" hidden={settled.length === 0}>
        <h3>
          Decided without you
          <span>{vetoes ? `${vetoes} vetoed` : 'veto what you do not want'}</span>
        </h3>
        <ul className="settled">
          {settled.map((answer) => (
            <Settled key={`${answer.key} ${answer.n}`} answer={answer} />
          ))}
        </ul>
      </section>
      <section className="group conversation" aria-labelledby={`${ws.id}/conversation`}>
        <talk.Conversation ws={ws} />
      </section>
      <section className="related" hidden={related.length === 0}>
        {related.map(([page, rows]) => (
          <Fragment key={page}>
            <h3>{page}</h3>
            <ul>
              {rows.map((r, i) => (
                <li key={i}>
                  <a id={`${ws.id}/${r.href}`} href={r.href}>
                    {r.title}
                  </a>
                  <span className="status" data-status={r.open ? 'waiting-on-you' : 'done'}>
                    {r.status}
                  </span>
                  <span className="by">{r.by}</span>
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
      </section>
      <section className="next" hidden={!ws.nextStep}>
        {ws.nextStep ? (
          <dl>
            {row('Next step', ws.nextStep.goal)}
            {row('Done when', ws.nextStep.doneWhen)}
            {ws.nextStep.freeze ? row('Code freeze', ws.nextStep.freeze) : null}
          </dl>
        ) : null}
      </section>
      <section className="group tasks" hidden={ws.tasks.length === 0}>
        <Tasks ws={ws} tasks={ws.tasks} />
      </section>
      <section className="reference">
        <Reference ws={ws} />
      </section>
      {ws.past ? <PastAnswers ws={ws} /> : null}
    </section>
  );
}

export function ThreadsView({
  rows,
}: {
  rows?: {
    id: string;
    url: string;
    name: string;
    isSaving: boolean;
    problem: string;
    unlink: () => void;
  }[];
}) {
  if (!rows) return null;
  return (
    <ul className="threads" aria-label="Slack threads">
      {rows.map(({ id, url, name, isSaving, problem, unlink }) => (
        <li key={id}>
          <a href={url} target="_blank" rel="noreferrer">
            {name}
          </a>
          <span role="status">{problem ? failedLine(problem) : null}</span>
          <button
            type="button"
            aria-label={`Unlink ${name}`}
            aria-disabled={isSaving}
            onClick={unlink}
          >
            Unlink
          </button>
        </li>
      ))}
    </ul>
  );
}
