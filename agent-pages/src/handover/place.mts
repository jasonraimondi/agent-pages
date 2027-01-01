import { dirId } from '../../store.mts';
import { matchesWaiter, processStart } from '../../waiter.mts';
import { type Desk, type Ea, endOf, type Holder, type Outcome } from './record.mts';
import { stageOf } from './stages.mts';

/** What an agent may do on a desk. */
export type Place =
  /** All. */
  | 'free'
  /** All, but it is to hand over. */
  | 'asked'
  /** It was asked, and another session took the desk since. */
  | 'replaced'
  /** It offered the desk and waits for the outcome. */
  | 'watching'
  /** Its first wait takes the desk. */
  | 'taking'
  /** A handover of others runs. */
  | 'closed'
  /** It handed the desk over. */
  | 'out'
  /** It came to take the desk and did not get it. */
  | 'stopped';

/** What the page gives an EA that it starts for a handover. The shell adds the process number, so that no agent the EA starts passes for it. */
export const startOf = (desk: string, h: number) => `${desk}-${h}`;

/** Whether the process that ran at a time has surely ended. Each answer can cost a `ps`, so it is asked for only where it counts. */
export const isGone = ({ pid, at }: Pick<Holder, 'pid' | 'at'>) => matchesWaiter(pid, at) === false;

/** An agent that runs a command on a desk. An agent of another kind than Claude Code has no process number. */
export class Caller {
  #pid: number | undefined;
  #start: string | undefined;
  /** A `wait` asks often, and each answer costs a `ps`. */
  #known = new Map<string, boolean>();

  /** `start` is the `EA_HANDOVER` of the agent. */
  constructor(pid: number | undefined, start?: string) {
    this.#pid = pid;
    this.#start = start;
  }

  /** Whether this is that process, or can be. */
  is(holder: Holder): boolean {
    if (holder.pid !== this.#pid) return false;
    const known = this.#known.get(holder.at) ?? !isGone(holder);
    this.#known.set(holder.at, known);
    return known;
  }

  /** Whether the page started this process to take a desk in handover `h`. */
  cameFor(dir: string, h: number): boolean {
    return this.#start === `${startOf(dirId(dir), h)}:${this.#pid}`;
  }

  /** Whether that is so for this process, or for the one that it comes from. */
  belongsTo(dir: string, h: number): boolean {
    return this.#start?.startsWith(`${startOf(dirId(dir), h)}:`) ?? false;
  }

  /** The caller as the EA that takes a desk now. */
  holder(terminal: string | undefined): Holder {
    // When the clock was set back since the start, a time before it would tell of another process.
    const at = Math.max(Date.now(), processStart(this.#pid!) ?? 0);
    return { pid: this.#pid!, at: new Date(at).toISOString(), terminal: terminal ?? '' };
  }
}

export const isSameAgent = (ea: Omit<NonNullable<Ea>, 'at'> | null, { pid, terminal }: Holder) =>
  ea?.pid === pid && ea.terminal === terminal;

/** The session that took a desk after `from` was asked to hand it over, if it can still run. */
export function takerAfter(from: Holder, ea: Ea): string | undefined {
  if (!ea || ea.pid === from.pid || (ea.pid && isGone({ pid: ea.pid, at: ea.at })))
    return undefined;
  return `another session${ea.terminal ? ` (${ea.terminal})` : ''} has this desk now`;
}

export function placeOn({ dir, hand, ends, ea }: Desk, caller: Caller): Place {
  if (ends.some(({ outcome, from }) => outcome === 'taken' && caller.is(from))) return 'out';
  const isStopped = ({ h, to }: Outcome) =>
    to ? caller.cameFor(dir, h) && !caller.is(to) : caller.belongsTo(dir, h);
  if (ends.some(isStopped)) return 'stopped';
  if (!hand) return 'free';
  const end = endOf(hand.h, ends);
  switch (stageOf(hand, end)) {
    case 'asked':
      if (!caller.is(hand.from)) return 'free';
      return takerAfter(hand.from, ea) ? 'replaced' : 'asked';
    case 'offered':
      if (caller.is(hand.from)) return 'watching';
      return caller.cameFor(dir, hand.h) ? 'taking' : 'closed';
  }
  // The fresh EA has the desk, but it waits there only once the wait of the old one has left.
  const to = end?.to;
  const isArriving = to && isSameAgent(ea, end.from) && !isGone(to);
  return isArriving && !caller.is(to) ? 'closed' : 'free';
}
