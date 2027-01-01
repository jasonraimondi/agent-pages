import { newKey } from '../shared/requests.ts';
import type { Status } from '../shared/events.ts';
import type { RoundData, SessionData, SessionRowData } from './types.ts';

type End = 'submitted' | 'aborted';
export type Refusal = {
  key: string;
  what: End;
  why: string;
  failedAt: number;
  status?: number;
  failures?: { name: string }[];
};

type State = {
  sessions: SessionRowData[];
  current: string | null;
  shown: SessionData | null;
  empty: string | null;
  connectionStatus: Status;
  updateAvailable: boolean;
  submittingCount: number;
  dragged: SessionRowData | null;
  unfolded: Set<number>;
  clock: number;
  refused: Refusal | null;
  lost: { key: string; what: End; at: number } | null;
  isOutdated: boolean;
  endedHere: string | null;
  endedAt: number;
};

export const state: State = {
  sessions: [],
  current: null,
  // The session on the page as the server last sent it, or the line that says why there is none.
  shown: null,
  empty: 'No session yet.',
  connectionStatus: 'connecting',
  updateAvailable: false,
  submittingCount: 0,
  dragged: null,
  // The numbers of the past rounds that show their questions. The others are folded to one line.
  unfolded: new Set<number>(),
  // Counts sessions asked for and saves confirmed, to tell which came first.
  clock: 0,
  // The last failed Submit or Abort, until the user changes something.
  refused: null,
  // A Submit or Abort without a reply: unlike refused, it outlives changes to input.
  lost: null,
  // Whether a load has changed an answer since the user pressed Submit.
  isOutdated: false,
  // The round ended here and where the page was scrolled at that click.
  endedHere: null,
  endedAt: 0,
};

// Names this page in its saves, so it can tell the news of its own input from that of another page.
export const PAGE = newKey();
export const submitKey = (round: RoundData, session = state.current) => `${session}/${round.n}`;
export const isOpen = (round: RoundData) => round.status === 'open';

/** What the server says about the unread answers of the session on the page, if it has some. */
export const unread = () => state.sessions.find((s) => s.id === state.current)?.unread;
export const isUnread = (round: RoundData) => unread()?.late.includes(round.n) ?? false;
export const isOver = (key?: string) =>
  state.shown?.rounds.some((round) => !isOpen(round) && submitKey(round) === key) ?? false;
