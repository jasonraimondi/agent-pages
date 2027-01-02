import { type ComponentType, Fragment, type ReactNode, type ToggleEvent } from 'react';
import type { Thread } from '../../slack/look.ts';
import type { FaultKind } from '../../src/slack/fault.ts';
import type { Problem } from '../../src/slack/problem.ts';
import { duration } from '../ea/conversation-types.ts';
import { ConnectionBanner } from '../shared/ConnectionBanner.tsx';
import type { Status } from '../shared/events.ts';
import { slackAppProblem } from '../shared/slack-app.ts';

const RETRY = 'Then try again here.';
const PROBLEMS: Partial<Record<FaultKind, ReactNode>> = {
  signedOut: (
    <>
      <strong>Claude is signed out of Slack.</strong> On your Mac, open <code>claude</code>, enter{' '}
      <code>/mcp</code>, choose Slack and sign in. {RETRY}
    </>
  ),
  claudeSignedOut: (
    <>
      <strong>Claude is signed out on your Mac.</strong> Open <code>claude</code> there and sign in.{' '}
      {RETRY}
    </>
  ),
  missing: (
    <>
      <strong>
        The server does not find <code>claude</code>.
      </strong>{' '}
      Install Claude Code on your Mac. {RETRY}
    </>
  ),
  changed: (
    <>
      <strong>The Slack connector has changed.</strong> The pages need an update before they read
      Slack again.
    </>
  ),
  slow: (
    <>
      <strong>The look took too long.</strong> Try again.
    </>
  ),
  unconnected: (
    <>
      <strong>Slack could not be read.</strong> Claude did not reach it.
    </>
  ),
  searches: (
    <>
      <strong>Slack could not be read.</strong> The searches were not complete.
    </>
  ),
  answer: (
    <>
      <strong>Slack could not be read.</strong> Claude did not do what the pages asked.
    </>
  ),
  refused: (
    <>
      <strong>Slack could not be read.</strong> Claude gave an error. The limit of your plan can be
      the reason.
    </>
  ),
  ended: (
    <>
      <strong>Slack could not be read.</strong> Claude stopped before the end.
    </>
  ),
};

/** Why there are threads and no word from Claude about them. */
const UNJUDGED: Partial<Record<FaultKind, ReactNode>> = {
  claudeSignedOut: PROBLEMS.claudeSignedOut,
  missing: PROBLEMS.missing,
  slow: (
    <>
      <strong>Claude took too long.</strong> Try again later.
    </>
  ),
  changed: (
    <>
      <strong>Claude had a tool that it may not have here, so the pages stopped it.</strong> They
      need an update first.
    </>
  ),
  refused: (
    <>
      <strong>Claude gave an error.</strong> The limit of your plan can be the reason.
    </>
  ),
};
const STOPPED = (
  <>
    <strong>Claude stopped before the end.</strong> Try again later.
  </>
);

function AppProblem({ problem }: { problem: Problem }) {
  return (
    <>
      <strong>Slack could not be read with your app.</strong> {slackAppProblem(problem)}
      {problem.kind === 'scopes'
        ? problem.missing.map((scope) => (
            <Fragment key={scope}>
              {' '}
              <code>{scope}</code>
            </Fragment>
          ))
        : null}
    </>
  );
}

const UNPROVEN =
  'Slack did not show who you are, because you sent no direct message in the last 7 days. Somebody can wait who is not here. Send a direct message, then check again.';

type Work = ComponentType<{ id: string; from: string; children?: ReactNode }>;
type Threads = {
  waiting: Thread[];
  unread: Thread[];
  calm: Thread[];
  isOld: boolean;
  time: string;
};

function List({ threads, now, Work }: { threads: Thread[]; now: number; Work: Work }) {
  return (
    <ul>
      {threads.map(({ id, from, where, at, url, state, line }) => (
        <li key={id}>
          <p className="facts">
            <strong>{from}</strong>
            <span>{where}</span>
            <span className="age">{duration(Math.max(now - at, 0))} ago</span>
          </p>
          {state === 'waits' ? <p>{line ?? 'Open it in Slack to read it.'}</p> : null}
          <Work id={id} from={from}>
            <a href={url} target="_blank" rel="noreferrer">
              Open in Slack
            </a>
          </Work>
        </li>
      ))}
    </ul>
  );
}

type Seen = Threads & {
  none: string;
  more: string[];
  isProven: boolean;
  /** The time on the clock. */
  pausedUntil?: string;
  keyProblem?: 'refused' | 'expires';
  unjudged?: FaultKind;
  unreadable: string[];
  isFoldOpen: boolean;
};

function SeenView({
  seen,
  now,
  Work,
  onToggle,
}: {
  seen: Seen;
  now: number;
  Work: Work;
  onToggle: (e: ToggleEvent<HTMLDetailsElement>) => void;
}) {
  const { waiting, unread, calm, isOld, time, none, more, isProven, unreadable, isFoldOpen } = seen;
  const { pausedUntil, keyProblem, unjudged } = seen;
  return (
    <>
      {waiting.length ? (
        <>
          <h2 id="waiting">
            {isOld ? `Waited on you at ${time}` : 'Waiting on you'} ({waiting.length})
          </h2>
          <List threads={waiting} now={now} Work={Work} />
        </>
      ) : (
        <p id="waiting" className="none">
          {none}
        </p>
      )}
      {more.length ? <p className="more">There can be more: {more.join(', and ')}.</p> : null}
      {pausedUntil ? (
        <p className="more">
          Slack asked for a pause until {pausedUntil}, so the look ended before it had read all.
        </p>
      ) : null}
      {keyProblem ? (
        <p className="problem">
          <strong>
            The look ended before it had read all, because your Slack app stopped working.
          </strong>{' '}
          {slackAppProblem({ kind: keyProblem })}
        </p>
      ) : null}
      {unjudged ? (
        <p className="problem">
          {UNJUDGED[unjudged] ?? STOPPED} So nobody judged the threads under “Not read”.
        </p>
      ) : null}
      {isProven ? null : <p className="more">{UNPROVEN}</p>}
      {unreadable.length ? (
        <p className="more">
          A file of the brief of {unreadable.join(' and of ')} cannot be read, so a thread in work
          there can look free. Nothing can start until an agent has repaired it.
        </p>
      ) : null}
      {unread.length ? (
        <>
          <h2 id="unread">Not read ({unread.length})</h2>
          <List threads={unread} now={now} Work={Work} />
        </>
      ) : null}
      {calm.length ? (
        <details id="calm" open={isFoldOpen} onToggle={onToggle}>
          <summary>Read, not waiting on you ({calm.length})</summary>
          <List threads={calm} now={now} Work={Work} />
        </details>
      ) : null}
    </>
  );
}

export type Message =
  | { kind: 'loading'; loadError: string }
  | { kind: 'off'; settings: string }
  | {
      kind: 'on';
      seen: Seen | null;
      now: number;
      status: string | null;
      line: string | null;
      problem: FaultKind | Problem | null;
      pressError: string;
      outcome: string;
      isBusy: boolean;
      canCheck: boolean;
    };

type Props = {
  connection: Status;
  updateAvailable: boolean;
  message: Message;
  onCheck: () => void;
  onToggle: (e: ToggleEvent<HTMLDetailsElement>) => void;
  Work: Work;
  Left: ComponentType;
};

function Inbox({
  message,
  onCheck,
  onToggle,
  Work,
  Left,
}: Omit<Props, 'connection' | 'updateAvailable'>) {
  if (message.kind === 'loading')
    return (
      <>
        <h1>Slack</h1>
        <p className="notes" role="status">
          {message.loadError
            ? `This cannot be shown now: ${message.loadError}. Trying again…`
            : 'Loading…'}
        </p>
      </>
    );
  if (message.kind === 'off')
    return (
      <>
        <h1>Slack</h1>
        <p className="none">
          Slack is off. <a href={message.settings}>Turn it on in Settings</a>.
        </p>
      </>
    );
  const { seen, now, status, line, problem, pressError, outcome, isBusy, canCheck } = message;
  return (
    <>
      <div className="top">
        <h1>Slack</h1>
        <button type="button" aria-disabled={isBusy || !canCheck} onClick={onCheck}>
          {problem && !isBusy ? 'Try again' : 'Check now'}
        </button>
      </div>
      <div className="notes" role="status">
        {status ?? (problem ? null : <span className="sr-only">{outcome}</span>)}
      </div>
      {line ? <p className="notes">{line}</p> : null}
      <div role="status">
        {isBusy ? null : pressError ? (
          <p className="problem">
            <strong>{pressError}</strong>
          </p>
        ) : problem ? (
          <p className="problem">
            {typeof problem === 'string' ? PROBLEMS[problem] : <AppProblem problem={problem} />}
            {seen ? ' The list below is old.' : ''}
          </p>
        ) : null}
      </div>
      {seen ? <SeenView seen={seen} now={now} Work={Work} onToggle={onToggle} /> : null}
      <Left />
      <p className="notes foot">
        Direct messages, mentions of you, and threads you wrote in. Mentions of a group, @here and
        @channel are not found, and messages by apps are not in the list.
      </p>
    </>
  );
}

export function InboxView({ connection, updateAvailable, ...inbox }: Props) {
  return (
    <>
      <ConnectionBanner
        status={connection}
        hasContent={false}
        isUnsaved={false}
        updateAvailable={updateAvailable}
      />
      <div className="inbox">
        <Inbox {...inbox} />
      </div>
    </>
  );
}

export function GroupsView({ threads }: { threads: Threads | null }) {
  if (!threads) return null;
  const { waiting, unread, calm, isOld } = threads;
  const row = (id: string, name: string, count: number) =>
    count ? (
      <a href={`#${id}`}>
        <span>{name}</span>
        <span className="count">{count}</span>
      </a>
    ) : null;
  return (
    <>
      {row('waiting', isOld ? 'Waited on you' : 'Waiting on you', waiting.length)}
      {row('unread', 'Not read', unread.length)}
      {row('calm', 'Read, not waiting', calm.length)}
    </>
  );
}
