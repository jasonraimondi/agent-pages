import type { Log } from './logs.ts';

const MINUTE = 60_000;
/** How long work is silent before the EA is asked. One command of Claude Code can run for 10 minutes and writes nothing meanwhile. */
export const ASK_MS = 12 * MINUTE;
/** How much later the user hears of it. */
export const TELL_MS = 5 * MINUTE;

export type Stall = {
  who: 'helper' | 'ea' | 'nobody' | 'no-ea';
  /** The same for as long as it is the same stall, also after a restart of the server. */
  key: string;
  since: number;
  helper?: string;
  /** The tasks in work that nobody works on. The page cannot tell on which task a helper works. */
  tasks: string[];
};

type Facts = {
  now: number;
  /** Silence from before this time does not count. */
  from: number;
  /** When the EA last wrote on the desk. */
  wroteAt: number;
  /** When an EA was last seen, if none is open now. */
  seenAt: number;
  /** The logs of the EA and its helpers, or null when no EA is open. */
  logs: Log[] | null;
  /** The tasks in work that wait on nobody. */
  tasks: string[];
};

/** What is quiet for too long, and the keys that can still come back. */
export function stallsOf({ now, from, wroteAt, seenAt, logs, tasks }: Facts): {
  due: Stall[];
  keys: Set<string>;
} {
  const isDue = (since: number) => now - Math.max(since, from) >= ASK_MS;
  const open = (logs ?? [])
    .filter(({ isOpen }) => isOpen)
    .map(({ helper, at }): Stall => {
      const who = helper === null ? 'ea' : 'helper';
      return {
        who,
        key: `${helper ?? 'ea'} ${at}`,
        since: at,
        tasks: [],
        ...(helper !== null && { helper }),
      };
    });
  const lastHelper = Math.max(0, ...(logs ?? []).flatMap((l) => (l.helper === null ? [] : l.at)));
  const idle: Stall = {
    who: logs ? 'nobody' : 'no-ea',
    key: [logs ? `nobody ${lastHelper}` : `no-ea ${Math.trunc(wroteAt)}`, ...tasks].join(' '),
    since: Math.max(wroteAt, seenAt, ...(logs ?? []).map(({ at }) => at)),
    tasks,
  };
  const all = open.length || !tasks.length ? open : [idle];
  return {
    due: all.filter(({ since }) => isDue(since)),
    keys: new Set([...open, idle].map(({ key }) => key)),
  };
}
