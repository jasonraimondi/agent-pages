import { AddressButton } from '../shared/AddressButton.tsx';
import { ConnectionBanner } from '../shared/ConnectionBanner.tsx';
import type { Status } from '../shared/events.ts';
import { GoButton } from '../shared/GoButton.tsx';
import { Handoff, rich } from '../shared/messages.tsx';
import { Round } from './Round.tsx';
import type { SessionData } from './types.ts';

export function SessionView({
  shown,
  empty,
  status,
  isUnsaved,
  updateAvailable,
}: {
  shown: SessionData | null;
  empty: string | null;
  status: Status;
  isUnsaved: boolean;
  updateAvailable: boolean;
}) {
  let before = 0;
  return (
    <>
      <ConnectionBanner
        status={status}
        hasContent={shown !== null}
        isUnsaved={isUnsaved}
        updateAvailable={updateAvailable}
      />
      {shown ? (
        <>
          <div className="session-bar">
            {shown.related.length ? (
              <div className="related">
                {shown.related.map((r) => (
                  <span key={r.href}>
                    <span className="where">{`${r.page}: `}</span>
                    <a href={r.href}>{r.title}</a>
                    {` · ${r.status}`}
                  </span>
                ))}
              </div>
            ) : null}
            {shown.agentPane ? (
              <span className="pane">
                <span className="where">{`Agent pane: ${shown.agentPane.label}`}</span>
                <AddressButton address={shown.agentPane.address} />
                <GoButton
                  link={shown.links.focus}
                  label={shown.agentPane.label}
                  body={{ session: shown.id }}
                />
              </span>
            ) : null}
          </div>
          <h1 className="session-title">{rich(shown.topic)}</h1>
          {shown.done ? (
            <section className="done-banner">
              <h2>Grill finished</h2>
              <p>Nothing more is waiting on you in this session.</p>
              {shown.done.handoff && shown.links.handoff ? (
                <Handoff
                  href={shown.links.handoff.href}
                  path={shown.done.handoff}
                  origin={`The grill behind it ran in ${shown.cwd}.`}
                />
              ) : null}
            </section>
          ) : null}
          {shown.rounds.map((round) => {
            const start = before;
            before += round.questions.length;
            return <Round key={round.n} round={round} before={start} />;
          })}
        </>
      ) : empty ? (
        <p className="empty">{empty}</p>
      ) : null}
    </>
  );
}
