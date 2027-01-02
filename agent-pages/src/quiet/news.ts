import { statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { placeOf, type Caller } from '../../ea/handover.ts';
import { waitFirst } from '../../ea/parallel.ts';
import { tenantKey } from '../../tenant.ts';
import { shellQuote } from '../../unread.ts';
import { lastChange } from '../launching/record.ts';
import { heard, noteHeard, savedNews, saveNews } from '../pulls/news.ts';
import { enabled } from '../pulls/pulls.ts';
import { type Stall, TELL_MS } from './stalls.ts';

const time = z.iso.datetime();
const quiet = z.object({
  kind: z.literal('quiet'),
  who: z.enum(['helper', 'ea', 'nobody', 'no-ea']),
  key: z.string(),
  since: time,
  /** When the EA was asked. */
  at: time,
  helper: z.string().optional(),
  tasks: z.array(z.string()),
});
type Quiet = z.infer<typeof quiet>;
/** That the user was told of a stall. */
const told = z.object({ kind: z.literal('quiet-told'), key: z.string(), at: time });

/** When the EA last wrote on a desk: a push, a reply or a progress line. */
export const wroteAt = (dir: string) =>
  Math.max(
    lastChange(dir, ['briefs']),
    statSync(join(dir, 'conversation.jsonl'), { throwIfNoEntry: false })?.mtimeMs ?? 0,
  );

/** When a `wait` told the EA of each stall. */
const askedOn = (dir: string) =>
  new Map(heard(dir).flatMap((h) => (typeof h === 'string' ? [] : [[h.key, h.at] as const])));

/** The stalls that the EA did not answer. What it wrote before it heard of one is no answer. */
function unanswered(dir: string, all: Quiet[]): Quiet[] {
  const asked = askedOn(dir);
  return all.filter(({ key }) => {
    const at = asked.get(key);
    return at === undefined || wroteAt(dir) <= Date.parse(at);
  });
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Saves what is quiet now, and gives it. */
export function recordQuiet(dir: string, due: Stall[], now: number): Quiet[] {
  const before = new Map(savedNews(dir, quiet).map((q) => [q.key, q.at]));
  const asked = askedOn(dir);
  const all = due.map((stall): Quiet => ({
    ...stall,
    kind: 'quiet',
    since: iso(stall.since),
    at: before.get(stall.key) ?? asked.get(stall.key) ?? iso(now),
  }));
  const open = unanswered(dir, all);
  saveNews(dir, 'quiet', open);
  return open;
}

/** Since when the user has to hear of a stall. Nobody can answer where no EA is open. */
const isLate = ({ who, at }: Quiet, now: number) =>
  now - Date.parse(at) >= (who === 'no-ea' ? 0 : TELL_MS);

/** The stalls of `open` that the user has to hear of now and was not told. */
export function untold(dir: string, open: Quiet[], now: number): Quiet[] {
  const before = new Set(savedNews(dir, told).map(({ key }) => key));
  return open.filter((q) => isLate(q, now) && !before.has(q.key));
}

/** Remembers that the user was told, for as long as a stall is among `keys`, which can still come back. */
export function noteTold(dir: string, late: Quiet[], keys: Set<string>, now: number): void {
  const before = savedNews(dir, told).filter(({ key }) => keys.has(key));
  const more = late.map(({ key }) => ({ kind: 'quiet-told' as const, key, at: iso(now) }));
  saveNews(dir, 'quiet-told', [...before, ...more]);
}

function clock(at: string, now: number): string {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(undefined, {
    ...(isToday ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** What the user reads of a stall. */
export function words(q: Quiet, now: number): string {
  const since = clock(q.since, now);
  const [are, them] =
    q.tasks.length === 1 ? ['1 task is', 'it'] : [`${q.tasks.length} tasks are`, 'them'];
  if (q.who === 'no-ea') return `No EA is open, and ${are} still marked as in work.`;
  if (q.who === 'ea') return `Your EA has been silent since ${since}.`;
  const what =
    q.who === 'helper'
      ? `A helper has been silent since ${since}.`
      : `${are} marked as in work, but nobody seems to have worked on ${them} since ${since}.`;
  return isLate(q, now)
    ? `${what} Your EA was asked at ${clock(q.at, now)} and has not answered.`
    : `${what} Your EA has been asked.`;
}

/** The lines on the brief. */
export const quietLines = (dir: string, tenant: string | undefined, now = Date.now()): string[] =>
  tenant && enabled(tenantKey(tenant))
    ? unanswered(dir, savedNews(dir, quiet)).map((q) => words(q, now))
    : [];

function pending(dir: string, tenant: string | undefined, me: Caller) {
  if (!tenant || !enabled(tenantKey(tenant))) return null;
  const asked = askedOn(dir);
  const news = savedNews(dir, quiet).filter(
    ({ who, key }) => (who === 'helper' || who === 'nobody') && !asked.has(key),
  );
  if (!news.length) return null;
  const place = placeOf(dir, me);
  return place === 'free' || place === 'asked' ? { news, place } : null;
}

export function hasQuiet(dir: string, tenant: string | undefined, me: Caller): boolean {
  try {
    return !!pending(dir, tenant, me);
  } catch {
    return false;
  }
}

export function claimQuiet(dir: string, tenant: string | undefined, me: Caller) {
  const next = pending(dir, tenant, me);
  if (!next) return null;
  const { news, place } = next;
  noteHeard(
    dir,
    news.map(({ key }) => ({ key, at: new Date().toISOString() })),
  );
  const restart =
    place === 'asked'
      ? 'leave its task to the fresh EA, because you are to hand the desk over'
      : 'start the same approved task again';
  const howToAnswer = `${waitFirst(shellQuote(dir))} Work on this desk has been silent since the time in "since". Look at the helper with the id in "helper", or without one at who works on the tasks in "tasks". Then say in one line what you found, with ea-page progress on the card, also when all is well: “The test run still goes, about 10 more minutes”. Only that line, a reply or a push from now on ends the alarm, and the user hears of it 5 minutes after it began. If a helper hangs, end that helper and ${restart}. If nobody works on a task, correct it in the brief: todo, done, or what it waits on. This approves nothing else.`;
  return {
    news: news.map(({ kind, helper, since, tasks }) => ({
      kind,
      ...(helper !== undefined && { helper }),
      since,
      tasks,
    })),
    howToAnswer,
  };
}
