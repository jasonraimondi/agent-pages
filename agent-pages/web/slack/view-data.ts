import type { Repository, ThreadCard } from '../../ea/server.ts';
import type { Link } from '../../server.ts';
import type { Thread } from '../../slack/look.ts';
import type { Reader, Seen } from '../../slack/server.ts';
import type { FaultKind } from '../../src/slack/fault.ts';
import type { Problem } from '../../src/slack/problem.ts';
import { isSlackAppProblem } from '../shared/slack-app.ts';

type Work = { ref?: string; card?: Omit<ThreadCard, 'thread' | 'at'>; links: { start?: Link } };
type SeenView = {
  seen: Seen;
  work: Record<string, Work>;
  repositories: (Repository & { isHere: boolean })[];
  unreadable: string[];
};
type EmptyView = { seen: null; work?: undefined; repositories?: undefined; unreadable?: undefined };
export type InboxView =
  | { on: false; links: { settings: Link } }
  | ({
      on: true;
      isLooking: boolean;
      problem: FaultKind | Problem | null;
      reader: Reader;
      now: number;
      askAgainIn?: number;
      links: { start: Link; check?: Link };
    } & (SeenView | EmptyView));

const faults = {
  slow: true,
  signedOut: true,
  claudeSignedOut: true,
  missing: true,
  changed: true,
  unconnected: true,
  searches: true,
  answer: true,
  refused: true,
  ended: true,
  stopped: true,
} satisfies Record<FaultKind, true>;

export const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);

const isLink = (x: unknown): x is Link =>
  isRecord(x) && typeof x.href === 'string' && (x.method === 'GET' || x.method === 'POST');

const isThread = (x: unknown): x is Thread =>
  isRecord(x) &&
  typeof x.id === 'string' &&
  typeof x.from === 'string' &&
  typeof x.where === 'string' &&
  typeof x.at === 'number' &&
  typeof x.url === 'string' &&
  (x.state === 'waits' || x.state === 'calm' || x.state === 'unread') &&
  (x.line === null || typeof x.line === 'string');

const isFault = (x: unknown): x is FaultKind => typeof x === 'string' && Object.hasOwn(faults, x);

const isReader = (x: unknown): x is Reader => x === 'connector' || x === 'app';

const isLook = (x: unknown): x is Seen =>
  isRecord(x) &&
  typeof x.at === 'number' &&
  typeof x.hasMore === 'boolean' &&
  typeof x.isProven === 'boolean' &&
  isReader(x.by) &&
  (x.hasWarning === undefined || typeof x.hasWarning === 'boolean') &&
  (x.pausedUntil === undefined || typeof x.pausedUntil === 'number') &&
  (x.keyProblem === undefined || x.keyProblem === 'refused' || x.keyProblem === 'expires') &&
  (x.unjudged === undefined || isFault(x.unjudged)) &&
  Array.isArray(x.threads) &&
  x.threads.every(isThread);

const isRepository = (x: unknown): x is SeenView['repositories'][number] =>
  isRecord(x) &&
  typeof x.key === 'string' &&
  typeof x.name === 'string' &&
  typeof x.isHere === 'boolean' &&
  Array.isArray(x.cards) &&
  x.cards.every(
    (c: unknown) => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string',
  );

const isCard = (x: unknown): x is NonNullable<Work['card']> =>
  isRecord(x) &&
  typeof x.href === 'string' &&
  typeof x.name === 'string' &&
  typeof x.repository === 'string' &&
  typeof x.isOpen === 'boolean' &&
  typeof x.isOld === 'boolean';

const isWork = (x: unknown): x is Work =>
  isRecord(x) &&
  (x.ref === undefined || typeof x.ref === 'string') &&
  (x.card === undefined || isCard(x.card)) &&
  isRecord(x.links) &&
  (x.links.start === undefined || isLink(x.links.start));

function isInboxView(x: unknown): x is InboxView {
  if (!isRecord(x) || !isRecord(x.links)) return false;
  if (x.on === false) return isLink(x.links.settings);
  return (
    x.on === true &&
    typeof x.isLooking === 'boolean' &&
    typeof x.now === 'number' &&
    (x.problem === null || isFault(x.problem) || isSlackAppProblem(x.problem)) &&
    isReader(x.reader) &&
    (x.askAgainIn === undefined || typeof x.askAgainIn === 'number') &&
    isLink(x.links.start) &&
    (x.links.check === undefined || isLink(x.links.check)) &&
    (x.seen === null ||
      (isLook(x.seen) &&
        isRecord(x.work) &&
        Object.values(x.work).every(isWork) &&
        Array.isArray(x.repositories) &&
        x.repositories.every(isRepository) &&
        Array.isArray(x.unreadable) &&
        x.unreadable.every((s: unknown) => typeof s === 'string')))
  );
}

export function inboxFrom(x: unknown): InboxView {
  if (isInboxView(x)) return x;
  throw new Error('the answer of the server cannot be read');
}
