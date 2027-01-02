import { submitLabel } from '../../blank.mjs';
import { ASK, NEW } from './conversation-types.ts';
import { AddressButton } from '../shared/AddressButton.tsx';
import { CancelUploads } from '../shared/CancelUploads.tsx';
import { ConnectionBanner } from '../shared/ConnectionBanner.tsx';
import { failedLine } from '../shared/failures.tsx';
import { GoButton } from '../shared/GoButton.tsx';
import { rich, UnreadLine } from '../shared/messages.tsx';
import { plural } from './desk.ts';
import { talk, linear } from './messages.ts';
import { Kept } from './Kept.tsx';
import { Parallel, type BriefProps } from './Brief.tsx';
import { Workstream } from './Workstream.tsx';
import { Overall } from './Overall.tsx';

export function BriefView({
  view,
  open,
  done,
  noted,
  isReady,
  toAnswer,
  lastSent,
  from,
  isWaiting,
  refused,
  blanks,
  isTold,
  uploads,
  saysEmpty,
  told,
  clearedStays,
  left,
  isStarting,
  isUnread,
  hasNews,
  goToTyped,
  parts,
  startEa,
  isRetry,
  activeWs,
  kept,
  handover,
  connectionStatus,
  updateAvailable,
  offlineLoad,
  problem,
  goToWaiting,
  current,
  goToTickets,
  ea,
  startedAt,
  isClosing,
  closeOld,
  closeError,
  toggleTickets,
  goToNext,
  isEmpty,
  sending,
  pressSubmit,
  isUnsaved,
  mark,
  stateText,
  memory,
  ticketsOpen,
  savedOpen,
  toggleSaved,
  onSubmit,
}: BriefProps) {
  const where =
    from.length === 1 ? (
      <span key="where" className="where">
        {from[0].name}
      </span>
    ) : (
      `${from.length} workstreams`
    );
  const tally = isReady
    ? [
        done ? [plural(done, 'answer', 'answers'), ' in ', where] : '',
        done && noted ? ' and ' : '',
        noted ? 'your note' : '',
        ' ready to submit.',
      ]
    : toAnswer && !lastSent
      ? 'Answer what you can and submit.'
      : '';
  const routine =
    isWaiting || refused ? null : [tally, ...blanks.filter(Boolean).map((text) => ' ' + text)];
  const startButton = (place: string) =>
    ea?.canStart || (isStarting && startedAt === place) ? (
      <button
        type="button"
        className="start-ea"
        aria-disabled={isStarting}
        onClick={() => startEa(place)}
      >
        {ea?.state === 'none' || isStarting ? 'Start your EA' : 'Try again'}
      </button>
    ) : null;
  return (
    <>
      <ConnectionBanner
        status={connectionStatus}
        hasContent={view !== null}
        isUnsaved={isUnsaved}
        updateAvailable={updateAvailable}
      />
      <p id="empty" className="empty" hidden={view !== null}>
        {offlineLoad
          ? 'No connection. Trying again…'
          : problem
            ? 'This desk cannot be shown: ' + problem
            : 'Loading the brief…'}
      </p>
      <header id="top" className="top" hidden={view === null}>
        {view ? (
          <>
            <h1>{rich(view.title)}</h1>
            <div className="meta">
              {view.asOf ? (
                <time dateTime={view.asOf}>
                  {'As of ' +
                    new Date(view.asOf).toLocaleString(undefined, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                </time>
              ) : null}
              {view.links.focus && view.agentPane ? (
                <span className="pane">
                  {`Agent pane: ${view.agentPane.label}`}
                  <GoButton link={view.links.focus} label={view.agentPane.label} />
                  <AddressButton
                    address={view.agentPane.address}
                    place={view.agentPane.host === 'herdr' ? view.agentPane.id : undefined}
                  />
                </span>
              ) : null}
            </div>
            <div className="tally">
              {open.length ? (
                <button
                  className="waiting"
                  type="button"
                  title="Go to the first open item"
                  onClick={goToWaiting}
                >{`${open.length} waiting on you`}</button>
              ) : (
                <span className="nothing">Nothing waits on you</span>
              )}
              <span className="parts" hidden={!toAnswer}>
                {parts}
              </span>
            </div>
            <p className="summary">{rich(view.summary)}</p>
            <div className="requests">
              <talk.NewRequest current={current}>
                <linear.TicketsButton id="open-tickets" onClick={goToTickets} />
                {isRetry ? null : startButton('top')}
              </talk.NewRequest>
              {view.links.parallel ? <Parallel /> : null}
              {view.links.ea ? (
                <>
                  <div className="ea-state">
                    <span className="status" role="status" data-status={mark}>
                      {stateText}
                    </span>
                    {isRetry ? startButton('retry') : null}
                  </div>
                  {ea?.quiet?.map((text) => (
                    <div key={text} className="handover">
                      <span className="status" data-status="unread">
                        {text}
                      </span>
                    </div>
                  ))}
                  <p className="meter">{memory}</p>
                  {handover ? (
                    <div className="handover">
                      <span className="status" data-status={handover.mark}>
                        {handover.text}
                      </span>
                      {ea?.handover?.links?.close ? (
                        <button
                          type="button"
                          className="close-old"
                          aria-label={isClosing ? undefined : 'Close the old session'}
                          aria-disabled={isClosing}
                          onClick={closeOld}
                        >
                          {isClosing ? 'Closing…' : 'Close'}
                        </button>
                      ) : null}
                      <span
                        className="status"
                        role="status"
                        data-status={closeError ? 'blocked' : null}
                      >
                        {closeError}
                      </span>
                    </div>
                  ) : null}
                </>
              ) : null}
              <talk.Questions />
              <linear.Tickets open={ticketsOpen} onToggle={toggleTickets} />
              <talk.Saved open={savedOpen} onToggle={toggleSaved} />
            </div>
          </>
        ) : null}
      </header>
      <section className="kept" aria-labelledby="kept-name" hidden={kept.length === 0}>
        <h2 id="kept-name" tabIndex={-1}>
          Typed but not sent
        </h2>
        <p>You did not send this, and Submit leaves it out. Copy what you still need.</p>
        {kept.map((card) => (
          <Kept key={'name' in card ? card.name : card.id} card={card} />
        ))}
      </section>
      <div id="workstreams">{activeWs ? <Workstream key={activeWs.id} ws={activeWs} /> : null}</div>
      <section id="overall" className="overall" aria-labelledby="overall-label" hidden={!toAnswer}>
        <Overall />
        <p className="submit-hint">{routine}</p>
      </section>
      <div id="send" className="send" hidden={!toAnswer && !hasNews}>
        <UnreadLine message={isUnread && !isStarting ? view?.unread?.message : undefined}>
          {(isUnread && !isStarting) || startedAt === 'bar' ? startButton('bar') : null}
        </UnreadLine>
        <button
          className="next-open"
          type="button"
          title="Go to the next open item"
          hidden={open.length === 0}
          onClick={goToNext}
        >
          Next <span aria-hidden="true">↓</span>
          {` ${open.length}`}
          <span className="unit"> open</span>
        </button>
        <span className="count" aria-live="polite">
          {told ? <span className="news">{told}</span> : null}
          {routine ? (
            <>
              {' '}
              <span className={toAnswer ? 'routine' : 'news'}>
                {saysEmpty ? clearedStays : routine}
              </span>
            </>
          ) : null}
          {left.length ? (
            <>
              {' '}
              <span className="left news">
                {`${plural(left.length, 'message is', 'messages are')} typed but not sent: `}
                <a href={`#${encodeURIComponent(left[0])}`} onClick={goToTyped}>
                  {left[0] === NEW
                    ? 'open the new request'
                    : left[0] === ASK
                      ? 'open the question'
                      : `open ${view?.workstreams.find((ws) => ws.id === left[0])?.name}`}
                </a>
                .
              </span>
            </>
          ) : null}
        </span>
        {uploads.length ? <CancelUploads uploads={uploads} /> : null}
        <button
          className={isEmpty ? 'primary hollow' : 'primary'}
          type="button"
          hidden={!toAnswer && !isTold}
          aria-disabled={sending}
          onPointerDown={pressSubmit}
          onClick={onSubmit}
        >
          {done ? submitLabel(done, done) : noted ? 'Submit your note' : 'Submit'}
        </button>
      </div>
    </>
  );
}

export function ParallelView({
  isOn,
  isSaving,
  problem,
  onClick,
  onChange,
}: {
  isOn: boolean;
  isSaving: boolean;
  problem: string;
  onClick: React.MouseEventHandler<HTMLInputElement>;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
}) {
  return (
    <div className="parallel">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={isOn}
          aria-disabled={isSaving}
          onClick={onClick}
          onChange={onChange}
        />
        Work in parallel
      </label>
      <span role="status">{problem ? failedLine(problem) : null}</span>
    </div>
  );
}
