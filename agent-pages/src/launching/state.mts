import { type Found, SHELLS, type Terminal } from '../herdr/herdr.mts';
import type { Handover } from '../handover/record.mts';
import { STEP_MS } from '../handover/moves.mts';
import { shown } from './desks.mts';
import type { SeenPane } from './panes.mts';
import type { Launch } from './record.mts';

const MINUTE = 60_000;
/** How long the shell that starts Claude Code can show before it. */
const SHELL_MS = MINUTE;
const SLOW_START_MS = 2 * MINUTE;
/** How long after its last act on a desk a terminal still counts as its EA. After that it does only while its agent works or asks. */
const SEEN_MS = 24 * 60 * MINUTE;

export type State =
  | 'waiting'
  | 'working'
  | 'stuck'
  | 'starting'
  | 'handover'
  | 'failed'
  | 'none'
  | 'refused'
  | 'unknown';

export type EaState = {
  state: State;
  text: string;
  /** Whether the user can ask for a start now. */
  canStart: boolean;
  askAgainIn: number;
  /** The terminal of the EA that this tells of, when it is known. */
  terminal?: string;
};

/** What a request for a start does in each state. He can try one that `looks again`, because the state can be known by then. */
const START: Record<State, 'runs one' | 'looks again' | 'not offered'> = {
  waiting: 'not offered',
  working: 'not offered',
  stuck: 'not offered',
  starting: 'not offered',
  handover: 'not offered',
  failed: 'runs one',
  none: 'runs one',
  refused: 'not offered',
  unknown: 'looks again',
};

export const startsOne = ({ state }: EaState) => START[state] === 'runs one';

const say = (state: State, text: string): EaState => ({
  state,
  text,
  canStart: START[state] !== 'not offered',
  askAgainIn: state === 'starting' ? 1_500 : 15_000,
});

const unknown = (why: string) =>
  say(
    'unknown',
    `${why} Anything you send is saved, but no EA starts until this page can tell. Try again later.`,
  );

const SILENT = unknown('Herdr did not answer, so this page cannot tell whether your EA is open.');

export const STARTING = say('starting', 'Starting your EA…');

const where = ({ address }: Terminal) => `in Herdr on your Mac (${address})`;

function stateIn(terminal: Terminal): EaState {
  switch (terminal.status) {
    case 'blocked':
      return say('stuck', `Your EA waits on a prompt. Answer it ${where(terminal)}.`);
    case 'error':
      return say('stuck', `Your EA stopped on an error. Look at it ${where(terminal)}.`);
    case 'working':
      return say(
        'working',
        'Your EA is open and busy. It reads what you send after what it does now.',
      );
    default:
      return say(
        'stuck',
        `Your EA is open but does not wait for messages. Tell it to go on ${where(terminal)}.`,
      );
  }
}

const describe = (terminal: Terminal): EaState => ({
  ...stateIn(terminal),
  terminal: terminal.address,
});

export const unreadable = (path: string) =>
  say(
    'refused',
    `This page cannot tell which EA works here, because it cannot read the file ${shown(path)}. What you send is kept, but no EA reads it until you repair this on your Mac. First close each tab in Herdr that has an EA of this desk. Only then move all files named handover.* out of that folder. Your next message then starts a new EA.`,
  );

/** `isOldGone` can cost a `ps`, so it is asked only where it counts. */
export function handingOver(
  { launchedAt, to }: Handover,
  isOldGone: () => boolean,
  now: number,
): EaState {
  const isLate = launchedAt && now - Date.parse(launchedAt) > STEP_MS;
  const orClose = () =>
    isOldGone() ? ', or close that tab, and this page starts another one' : '';
  const late =
    isLate && to
      ? ` It has not begun yet, so look at it in Herdr on your Mac (${to})${orClose()}.`
      : '';
  return say('handover', `A fresh EA is taking over. What you send is kept for it.${late}`);
}

/** The state of a desk as far as its waits and the terminal that the page started tell it, or null when neither is there. */
export function stateOfOwn(
  waits: { terminal?: string }[],
  own: Found,
  { launch, isUp }: { launch: Launch | null; isUp: boolean },
  now: number,
): EaState | null {
  if (own?.status === 'blocked') return describe(own);
  if (waits.length) {
    const { terminal } = waits[0];
    return {
      ...say('waiting', 'Your EA is open and gets what you send.'),
      // An older EA can wait while the one that this page started comes up.
      ...(terminal && (!own || own.address === terminal) && { terminal }),
    };
  }
  if (own === undefined) return SILENT;
  if (!own) return null;
  const age = launch ? now - Date.parse(launch.at) : 0;
  const isShell = own.status === null && SHELLS.has(own.program ?? '');
  if (isShell && age > SHELL_MS) {
    return say(
      'stuck',
      `Your EA no longer runs, but its terminal is still open. Close that tab ${where(own)}, then start your EA again.`,
    );
  }
  if (isUp || own.status === 'error') return describe(own);
  if (age < SLOW_START_MS) return STARTING;
  return say(
    'stuck',
    `Your EA has not begun to read messages ${Math.floor(age / MINUTE)} minutes after its start. Look at it ${where(own)}.`,
  );
}

export const isRecent = ({ at }: SeenPane, now: number) => now - at < SEEN_MS;

/** Whether the agent in a terminal that worked on the desk still counts. Between two turns it looks idle while its own work still runs. */
export const counts = (terminal: Terminal, seen: SeenPane, now: number) =>
  isRecent(seen, now) ||
  terminal.running.length > 0 ||
  terminal.status === 'working' ||
  terminal.status === 'blocked';

/**
 * What the terminals say in which agents worked on the desk, or null when none of them can still hold an EA.
 * `outside` is one that Herdr cannot know.
 */
export function stateOfPanes(found: Found[], outside: SeenPane | undefined): EaState | null {
  const live = found.filter((t) => t != null);
  const open = live.filter(
    (t) => t.status !== null || (t.program !== null && !SHELLS.has(t.program)),
  );
  if (open.length) return describe(open.find((t) => t.status === 'working') ?? open[0]);
  if (found.includes(undefined) || live.some((t) => t.status === null && t.program === null)) {
    return SILENT;
  }
  if (!outside) return null;
  const { label, id } = outside.pane;
  return {
    ...unknown(
      `Your EA last ran outside Herdr (${label}), so this page cannot tell whether it is still open.`,
    ),
    terminal: id,
  };
}

/** The state of a desk on which no EA is open. */
export function stateWithout(
  refusal: string | null,
  { launch, isUp }: { launch: Launch | null; isUp: boolean },
  hasUnread: () => boolean,
): EaState {
  if (refusal) {
    return say('refused', `No EA is open, and this page cannot start one: ${refusal}`);
  }
  if (launch && !launch.closedAt && !isUp) {
    const ended = launch.terminal
      ? 'Claude Code ended before it was ready.'
      : 'the start was interrupted.';
    return say('failed', `Your EA could not start: ${launch.error ?? ended}`);
  }
  if (hasUnread()) return say('none', 'No EA is open, so nobody has read what you sent.');
  return say(
    'none',
    launch?.closedAt
      ? 'Your EA closed after a quiet day.'
      : 'No EA is open. A message or your answers start one.',
  );
}
