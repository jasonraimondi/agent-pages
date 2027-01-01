import * as Data from 'effect/Data';

/** How long the server waits after each failure in a row. */
export const RETRY_MS = [2, 4, 8, 15].map((minutes) => minutes * 60_000);

/**
 * Why the server has no fresh answer: Linear does not answer, asked for a pause, or refuses the key, or there is no key
 * to read. The first two end by themselves at `until`, and the others when the user has the key checked again.
 */
export type Problem =
  | { kind: 'silent' | 'paused'; until: number }
  | { kind: 'refused' | 'unreadable' };

/** `isOfQuery` says that Linear answered and named an error, so that another query can work. */
export class Fault extends Data.TaggedError('Fault')<{
  kind: Problem['kind'];
  until?: number;
  isOfQuery?: boolean;
}> {
  override get message() {
    return this.kind;
  }
}

/** `over` is a pause whose time has passed while nothing was read since. */
type Stage = Problem['kind'] | 'over';

const stageOf = (problem: Problem, now: number): Stage =>
  problem.kind === 'paused' && now >= problem.until ? 'over' : problem.kind;

/** `keyFound` is a key for a tenant that turns Linear on, and `keyChecked` one that the user had read again. */
export type GoodNews = 'ticketsRead' | 'teamsRead' | 'keyFound' | 'keyChecked';

/** The problems that each good news ends. It leaves the others as they are, and a failure takes the place of any. */
const ENDS: Record<GoodNews, readonly Stage[]> = {
  ticketsRead: ['silent', 'paused', 'over', 'refused', 'unreadable'],
  teamsRead: ['silent'],
  keyFound: ['unreadable'],
  keyChecked: ['silent', 'over', 'refused', 'unreadable'],
};

export const afterNews = (problem: Problem | null, news: GoodNews, now: number): Problem | null =>
  problem && ENDS[news].includes(stageOf(problem, now)) ? null : problem;

/** What a failure leaves behind, after `failures` others in a row. */
export function afterFailure(err: unknown, failures: number, now: number): Problem {
  const { kind, until } = err instanceof Fault ? err : new Fault({ kind: 'silent' });
  if (kind === 'silent') {
    return { kind, until: now + RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] };
  }
  return kind === 'paused' ? { kind, until: until! } : { kind };
}

/** Whether even the user cannot have Linear asked now. */
export const isHeld = (problem: Problem | null, now: number): boolean =>
  problem !== null && ['paused', 'refused', 'unreadable'].includes(stageOf(problem, now));
