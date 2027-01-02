import type { AttachmentView } from '../../attach.ts';
import type { Line, Conversations, Message, Mode } from '../../ea/conversation.ts';
import type { Link } from '../../server.ts';

type Size = NonNullable<Message['size']>;
export type Place = NonNullable<Message['place']>;
export type ShownLine = Omit<Line, 'attachments'> & { attachments?: AttachmentView[] };
type Saved = Conversations['saved'][number];
export type Idea = Omit<Saved, 'attachments' | 'words'> & {
  attachments?: AttachmentView[];
  words: ShownLine[];
};
export type AskedQuestion = Omit<Conversations['questions'][number], 'lines'> & {
  lines: ShownLine[];
};
export type Work = {
  id: string;
  name: string;
  status: string;
  conversation?: { lines: ShownLine[]; earlier: number };
};
export type TicketWork = Work & {
  tickets?: string[];
  tasks: { state: string }[];
  questions: { draft?: { ticket?: string; title?: string } }[];
  isTicketCard?: boolean;
};
export type BriefView = {
  workstreams: Work[];
  offBrief?: Work[];
  saved?: Idea[];
  questions?: AskedQuestion[];
  now?: number;
  folded?: Conversations['folded'];
  links: { message?: Link; attach?: Link; ask?: Link };
  maxMessage: number;
  ticketPlaces?: Place[];
  lostLines?: number;
};
export type Typed = {
  text: string;
  mode: Mode;
  attachments: AttachmentView[];
  name: string;
  /** The card that a question is about. */
  about?: string;
};
export type ComposerDraft = Typed & {
  open: boolean;
  error: string;
  lacksFile: boolean;
  uploading: number;
};
export type Post = Pick<Typed, 'text' | 'mode' | 'attachments'> & {
  key?: string;
  workstream: string | null;
  ticket?: string;
  size?: Size;
  place?: Place;
};
export type PendingMessage = Post & {
  key: string;
  at: number;
  refused?: string;
  failed?: string;
  taken?: boolean;
  old?: boolean;
};

export const MODES: Record<Mode, { label: string; hint?: string; localHint?: string }> = {
  auto: { label: 'Auto', hint: 'Your EA does what your words ask, and no more.' },
  brainstorm: { label: 'Brainstorm', hint: 'Talk the idea through. Nothing gets built.' },
  research: { label: 'Research', hint: 'Look into it and report. Nothing gets built.' },
  build: { label: 'Build', hint: 'Starts the work, up to a draft PR. It asks before a merge.' },
  later: {
    label: 'Save for later',
    hint: 'Your EA puts it in the backlog. Start it when you want.',
  },
  ticket: { label: 'Make a ticket' },
  ask: { label: 'Question', hint: 'Your EA looks it up and answers. It starts no work.' },
  plan: {
    label: 'Plan first',
    hint: 'Your EA reads the ticket and shows you a plan here. Nothing gets built and Linear does not change.',
    localHint: 'Your EA reads the ticket and shows you a plan here. Nothing gets built.',
  },
};
// The tickets that he can ask for in each place, the usual one first.
export const WISHES: Record<Place, { size: Size; label: string }[]> = {
  linear: [
    { size: 'complete', label: 'Linear, complete text' },
    { size: 'short', label: 'Linear, my words' },
  ],
  local: [
    { size: 'short', label: 'This Mac, my words' },
    { size: 'complete', label: 'This Mac, complete text' },
  ],
};
const TICKET_MODES: Mode[] = ['plan', 'build', 'brainstorm'];
const WORK_MODES: Mode[] = ['auto', 'brainstorm', 'research', 'build'];
export const LONG_MS = 3 * 60_000;
/** The key of the composer for a new request, which has no workstream yet. */
export const NEW = '';
// No id of a workstream holds a "/".
/** The key of the composer for a question. */
export const ASK = 'ask/';
/** The composers that stand above the cards, whichever card is open. */
export const isOnTop = (id: string) => id === NEW || id === ASK;

// The composer that starts a ticket.
export const TICKET = 'ticket/';
export const ticketIn = (id: string) =>
  id.startsWith(TICKET) ? id.slice(TICKET.length) : undefined;
export const modesFor = (id: string): Mode[] =>
  ticketIn(id)
    ? TICKET_MODES
    : id === ASK
      ? ['ask']
      : id === NEW
        ? [...WORK_MODES, 'later']
        : WORK_MODES;

export const fieldId = (id: string) =>
  id === NEW ? 'new-request' : id === ASK ? 'ask-question' : `${id}/steer`;

export function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}

export function clockTime(at: string | number) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(undefined, {
    ...(today ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const isMode = (value: unknown): value is Mode =>
  typeof value === 'string' && Object.hasOwn(MODES, value);
